/* Visualizzatore di nuvole di punti per la presentazione (three.js).
 * Le nuvole arrivano da data/<nome>.js (generati con strumenti/converti_ply.py)
 * e si trovano in window.NUVOLE[<nome>].
 *
 * Markup:
 *  <div class="visualizzatore" data-nuvole="gt,pred" data-convenzione="opencv">
 *    <div class="comandi3d"></div>
 *    <div class="vista3d"></div>
 *  </div>
 * data-convenzione: "opencv" (y in basso, z in avanti, default) oppure "opengl".
 */
(function () {
  const COLORI_SOVRAPPOSTE = [[31, 111, 209], [200, 16, 46], [46, 139, 87]];

  // three.js lavora in spazio colore lineare: converto i colori sRGB
  const lin = (v) => Math.pow(v / 255, 2.2);

  function decodifica(b64, Tipo) {
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return new Tipo(buf.buffer);
  }

  function creaGeometria(d, opencv) {
    const q = decodifica(d.pos, Int16Array);
    const pos = new Float32Array(q.length);
    for (let i = 0; i < q.length; i += 3) {
      const x = q[i] * d.scala, y = q[i + 1] * d.scala, z = q[i + 2] * d.scala;
      pos[i] = x;
      pos[i + 1] = opencv ? -y : y;
      pos[i + 2] = opencv ? -z : z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    let col;
    if (d.col) {
      const c = decodifica(d.col, Uint8Array);
      col = new Float32Array(c.length);
      for (let i = 0; i < c.length; i++) col[i] = lin(c[i]);
    } else {
      col = new Float32Array(pos.length);
      const k = (d.colore || [180, 180, 180]).map(lin);
      for (let i = 0; i < col.length; i += 3) { col[i] = k[0]; col[i + 1] = k[1]; col[i + 2] = k[2]; }
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.userData.coloriOriginali = col;
    return g;
  }

  function coloreUnico(g, rgb) {
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i += 3) { col[i] = lin(rgb[0]); col[i + 1] = lin(rgb[1]); col[i + 2] = lin(rgb[2]); }
    return col;
  }

  function Visualizzatore(radice) {
    this.radice = radice;
    this.vista = radice.querySelector(".vista3d");
    this.comandi = radice.querySelector(".comandi3d");
    this.nomi = (radice.dataset.nuvole || "").split(",").map((s) => s.trim()).filter(Boolean);
    this.opencv = (radice.dataset.convenzione || "opencv") === "opencv";
    this.attivo = false;
    this.pronto = false;
  }

  Visualizzatore.prototype.inizializza = function () {
    if (this.pronto) return;
    this.pronto = true;
    const disponibili = this.nomi.filter((n) => window.NUVOLE && window.NUVOLE[n]);
    if (!window.THREE || disponibili.length === 0) {
      this.vista.innerHTML = '<div class="avviso3d">Nessuna nuvola trovata. Converti i file .ply con<br><code>python strumenti/converti_ply.py file.ply --nome ' +
        (this.nomi[0] || "gt") + "</code></div>";
      return;
    }
    const W = this.vista.clientWidth, H = this.vista.clientHeight;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(W, H, false);
    this.renderer.setClearColor(0xffffff, 1);
    this.vista.appendChild(this.renderer.domElement);

    this.scena = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, W / H, 0.01, 1000);
    this.materiale = new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true });

    this.oggetti = {};
    disponibili.forEach((n) => {
      const g = creaGeometria(window.NUVOLE[n], this.opencv);
      const p = new THREE.Points(g, this.materiale);
      p.visible = false;
      this.scena.add(p);
      this.oggetti[n] = p;
    });

    // Centra rispetto alla prima nuvola, guardando dal lato dell'origine (la prima camera)
    const primo = this.oggetti[disponibili[0]].geometry;
    primo.computeBoundingSphere();
    const centro = primo.boundingSphere.center.clone();
    const raggio = primo.boundingSphere.radius;
    const dir = centro.clone().negate();
    if (dir.length() < 1e-6) dir.set(0, 0, 1);
    dir.normalize().add(new THREE.Vector3(0, 0.35, 0)).normalize();
    this.camera.position.copy(centro).addScaledVector(dir, raggio * 1.35);
    this.controlli = new OrbitControls(this.camera, this.renderer.domElement);
    this.controlli.target.copy(centro);
    this.controlli.enableDamping = true;
    this.controlli.update();
    this.posizioneIniziale = this.camera.position.clone();

    this.creaComandi(disponibili);
    this.mostra(disponibili.length > 1 ? "__tutte" : disponibili[0]);

    const self = this;
    new ResizeObserver(() => self.ridimensiona()).observe(this.vista);
    // Movimento "cinematografico": la camera oscilla davanti alla scena, come una ripresa a mano,
    // senza mai girarle intorno (il retro della ricostruzione non si vede). Attivo di default.
    this.base = { centro: centro.clone(), dir: dir.clone(), dist: raggio * 1.35 };
    this.cinema = (this.radice.dataset.cinema || "on") !== "off";
    this.tCinema = performance.now() / 1000;
    this.daPos = this.camera.position.clone();
    if (this.bottoneCinema) this.bottoneCinema.classList.toggle("attivo", this.cinema);
    this.controlli.addEventListener("start", () => self.impostaCinema(false));
    (function ciclo() {
      requestAnimationFrame(ciclo);
      if (!self.attivo) return;
      if (self.cinema) self.passoCinema(); else self.controlli.update();
      self.renderer.render(self.scena, self.camera);
    })();
  };

  Visualizzatore.prototype.creaComandi = function (disponibili) {
    const self = this;
    const bottoni = disponibili.map((n) => [n, window.NUVOLE[n].etichetta || n]);
    if (disponibili.length > 1) bottoni.push(["__tutte", "Sovrapposte"]);
    this.comandi.innerHTML = "";
    this.bottoni = {};
    bottoni.forEach(([chiave, testo]) => {
      const b = document.createElement("button");
      b.textContent = testo;
      b.onclick = () => self.mostra(chiave);
      this.comandi.appendChild(b);
      this.bottoni[chiave] = b;
    });
    const mov = document.createElement("button");
    mov.textContent = "Movimento camera";
    mov.onclick = () => self.impostaCinema(!self.cinema);
    this.comandi.appendChild(mov);
    this.bottoneCinema = mov;
    const reset = document.createElement("button");
    reset.textContent = "Vista iniziale";
    reset.onclick = () => { self.impostaCinema(false); self.camera.position.copy(self.posizioneIniziale);
      self.controlli.target.copy(self.base.centro); self.controlli.update(); };
    this.comandi.appendChild(reset);

    this.legenda = document.createElement("div");
    this.legenda.className = "legenda3d";
    this.vista.appendChild(this.legenda);
  };

  Visualizzatore.prototype.impostaCinema = function (on) {
    this.cinema = on;
    if (this.bottoneCinema) this.bottoneCinema.classList.toggle("attivo", on);
    if (on) {
      // riparte dalla vista frontale con una transizione morbida dalla posizione attuale
      this.tCinema = performance.now() / 1000;
      this.daPos = this.camera.position.clone();
      this.controlli.target.copy(this.base.centro);
    }
  };

  // Posizione della camera nel movimento: piccola oscillazione orizzontale (±22°),
  // leggera variazione di quota (±6°) e di distanza (±5%), con periodi diversi.
  Visualizzatore.prototype.posCinema = function (t) {
    const b = this.base, P = 2 * Math.PI;
    const yaw = 0.38 * Math.sin(P * t / 18);
    const pitch = 0.10 * Math.sin(P * t / 11);
    const dist = b.dist * (1 + 0.05 * Math.sin(P * t / 23));
    const su = new THREE.Vector3(0, 1, 0);
    const v = b.dir.clone().applyAxisAngle(su, yaw);
    const destra = new THREE.Vector3().crossVectors(su, v).normalize();
    v.applyAxisAngle(destra, -pitch);
    return b.centro.clone().addScaledVector(v, dist);
  };

  Visualizzatore.prototype.passoCinema = function () {
    const t = performance.now() / 1000 - this.tCinema;
    const p = this.posCinema(t);
    const a = Math.min(1, t / 1.5), k = a * a * (3 - 2 * a);
    this.camera.position.copy(this.daPos.clone().lerp(p, k));
    this.camera.lookAt(this.base.centro);
  };

  Visualizzatore.prototype.mostra = function (chiave) {
    const nomi = Object.keys(this.oggetti);
    nomi.forEach((n, i) => {
      const p = this.oggetti[n], g = p.geometry;
      const visibile = chiave === "__tutte" || chiave === n;
      p.visible = visibile;
      const col = chiave === "__tutte" ? coloreUnico(g, COLORI_SOVRAPPOSTE[i % 3]) : g.userData.coloriOriginali;
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    });
    Object.entries(this.bottoni).forEach(([k, b]) => b.classList.toggle("attivo", k === chiave));
    if (chiave === "__tutte") {
      this.legenda.style.display = "";
      this.legenda.innerHTML = nomi.map((n, i) => {
        const c = COLORI_SOVRAPPOSTE[i % 3];
        return '<b style="background:rgb(' + c.join(",") + ')"></b>' + (window.NUVOLE[n].etichetta || n);
      }).join("");
    } else {
      this.legenda.style.display = "none";
    }
  };

  Visualizzatore.prototype.ridimensiona = function () {
    if (!this.renderer) return;
    const W = this.vista.clientWidth, H = this.vista.clientHeight;
    if (!W || !H) return;
    this.renderer.setSize(W, H, false);
    this.camera.aspect = W / H;
    this.camera.updateProjectionMatrix();
  };

  window.attivaVisualizzatori = function (deck) {
    const lista = Array.from(document.querySelectorAll(".visualizzatore")).map((r) => new Visualizzatore(r));
    function aggiorna() {
      const corrente = deck.getCurrentSlide();
      lista.forEach((v) => {
        const visibile = corrente && corrente.contains(v.radice);
        if (visibile) { v.inizializza(); v.ridimensiona(); }
        v.attivo = !!visibile;
      });
    }
    // Esportazione PDF (?print-pdf): ogni nuvola diventa un'immagine statica
    if (/print-pdf/i.test(window.location.search)) {
      const fotografa = () => lista.forEach((v) => {
        if (v.fotografata) return;
        v.inizializza();
        if (!v.renderer) return;
        v.fotografata = true;
        v.ridimensiona();
        v.mostra(Object.keys(v.oggetti).length > 1 ? "__tutte" : Object.keys(v.oggetti)[0]);
        v.renderer.render(v.scena, v.camera);
        const img = document.createElement("img");
        img.src = v.renderer.domElement.toDataURL("image/png");
        img.style.cssText = "width:100%;height:100%;object-fit:contain;display:block";
        v.renderer.domElement.replaceWith(img);
        v.comandi.style.visibility = "hidden";
      });
      deck.on("pdf-ready", fotografa);
      if (deck.isReady && deck.isReady()) setTimeout(fotografa, 300);
      return;
    }
    deck.on("ready", aggiorna);
    deck.on("slidechanged", aggiorna);
    deck.on("resize", aggiorna);
    aggiorna();
  };
})();
