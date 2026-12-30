/* Punta Arena — tienda estática: catálogo desde Google Sheets (con respaldo local), carrito y pedido por WhatsApp */
(function () {
  'use strict';

  var CONFIG = null;
  var PRODUCTOS = [];
  var POR_GRUPO = new Map();
  var CARRITO = [];
  var BEBIDAS = { refrescantes: [], relajantes: [], combos: [] };
  var CLAVE_CARRITO = 'puntaArenaCarrito_v1';
  var ULTIMA_FUENTE = '';

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function fmt(n) { return '$' + Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pesoGramos(pres) {
    var m = String(pres || '').toLowerCase().replace(',', '.').match(/([\d.]+)\s*(kg|kilo|g|gr|ml|l|lt|pz|pieza)?/);
    if (!m) return 999999;
    var n = parseFloat(m[1]); var u = m[2] || 'g';
    if (u.indexOf('k') === 0 || u === 'l' || u === 'lt') return n * 1000;
    return n;
  }

  /* ---------------- CSV ---------------- */
  function parseCSV(texto) {
    var filas = [], fila = [], campo = '', entreComillas = false;
    texto = String(texto || '').replace(/^\uFEFF/, '');
    for (var i = 0; i < texto.length; i++) {
      var c = texto[i];
      if (entreComillas) {
        if (c === '"') {
          if (texto[i + 1] === '"') { campo += '"'; i++; } else { entreComillas = false; }
        } else { campo += c; }
      } else if (c === '"') { entreComillas = true; }
      else if (c === ',') { fila.push(campo); campo = ''; }
      else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ''; }
      else if (c !== '\r') { campo += c; }
    }
    if (campo.length || fila.length) { fila.push(campo); filas.push(fila); }
    return filas.filter(function (f) { return f.some(function (v) { return String(v).trim() !== ''; }); });
  }

  function normalizarFilas(filas) {
    if (!filas.length) return [];
    var headers = filas[0].map(function (h) { return String(h).trim().toLowerCase(); });
    var idx = {};
    headers.forEach(function (h, i) { idx[h] = i; });
    if (!('codigo' in idx) || !('precio' in idx)) return [];
    var out = [];
    for (var f = 1; f < filas.length; f++) {
      var row = {};
      headers.forEach(function (h, i) { row[h] = String(filas[f][i] == null ? '' : filas[f][i]).trim(); });
      if (String(row.activo || '1') === '0') continue;
      out.push(row);
    }
    return out;
  }

  function construirCatalogo(rows) {
    var grupos = new Map();
    rows.forEach(function (r, i) {
      var num = function (v) { return Number(String(v || '0').replace(/[^0-9.-]/g, '')) || 0; };
      var precioBase = num(r.precio);
      var oferta = num(r.precio_oferta);
      var enOferta = String(r.en_oferta) === '1' && oferta > 0 && oferta < precioBase;
      var precio = enOferta ? oferta : precioBase;
      if (!(precio > 0) || !r.nombre) return;
      var clave = r.grupo || r.codigo || r.nombre;
      if (!grupos.has(clave)) {
        grupos.set(clave, {
          grupo: clave, nombre: r.nombre, categoria: r.categoria || 'Otros', descripcion: r.descripcion || r.nombre,
          descripcionLarga: r.descripcion_larga || r.descripcion || '', imagen: r.imagen || 'images/logo-punta-arena.png',
          destacado: false, orden: 9999, presentaciones: []
        });
      }
      var g = grupos.get(clave);
      if (r.descripcion_larga) g.descripcionLarga = r.descripcion_larga;
      if (r.imagen) g.imagen = r.imagen;
      if (String(r.destacado) === '1') g.destacado = true;
      g.orden = Math.min(g.orden, i + 1);
      g.presentaciones.push({
        codigo: r.codigo || clave, presentacion: r.presentacion || '', precio: precio, precioBase: precioBase,
        precioOferta: oferta || null, enOferta: enOferta, precioAntes: enOferta ? precioBase : null,
        stock: num(r.stock), unidad: r.unidad || ''
      });
    });
    var lista = Array.from(grupos.values());
    lista.forEach(function (g) {
      g.presentaciones.sort(function (a, b) { return pesoGramos(a.presentacion) - pesoGramos(b.presentacion); });
      g.precioMin = Math.min.apply(null, g.presentaciones.map(function (p) { return p.precio; }));
      g.tieneOferta = g.presentaciones.some(function (p) { return p.enOferta; });
    });
    var ordenCat = (CONFIG && CONFIG.categorias) || [];
    lista.sort(function (a, b) {
      var ca = ordenCat.indexOf(a.categoria), cb = ordenCat.indexOf(b.categoria);
      if (ca < 0) ca = 99; if (cb < 0) cb = 99;
      return ca - cb || a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es');
    });
    return lista;
  }

  async function cargarConfig() {
    var r = await fetch('data/config.json', { cache: 'no-store' });
    CONFIG = await r.json();
  }

  async function cargarBebidas() {
    try {
      var r = await fetch('data/bebidas.json', { cache: 'no-store' });
      var datos = await r.json();
      if (datos && Array.isArray(datos.refrescantes)) BEBIDAS = datos;
    } catch (e) { /* sin bebidas cargadas */ }
  }

  async function cargarCatalogo() {
    var rows = [];
    // 1) Hoja de Google en vivo (precios siempre iguales al POS)
    if (CONFIG.sheetCsvUrl) {
      try {
        var ctrl = new AbortController();
        var timer = setTimeout(function () { ctrl.abort(); }, 6500);
        var url = CONFIG.sheetCsvUrl + (CONFIG.sheetCsvUrl.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
        var resp = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
        clearTimeout(timer);
        if (resp.ok) {
          var filas = parseCSV(await resp.text());
          var norm = normalizarFilas(filas);
          if (norm.length) { rows = norm; ULTIMA_FUENTE = 'google-sheets'; }
        }
      } catch (e) { /* respaldo local */ }
    }
    // 2) Respaldo local
    if (!rows.length) {
      try {
        var r = await fetch('data/catalogo.json', { cache: 'no-store' });
        var datos = await r.json();
        if (Array.isArray(datos) && datos.length && Array.isArray(datos[0])) rows = normalizarFilas(datos);
        else if (Array.isArray(datos)) rows = datos.map(function (o) { var n = {}; Object.keys(o).forEach(function (k) { n[String(k).toLowerCase()] = o[k]; }); return n; });
        ULTIMA_FUENTE = 'respaldo-local';
      } catch (e) { rows = []; }
    }
    PRODUCTOS = construirCatalogo(rows);
    POR_GRUPO = new Map(PRODUCTOS.map(function (p) { return [p.grupo, p]; }));
  }

  /* ---------------- Carrito ---------------- */
  function cargarCarrito() {
    try { CARRITO = JSON.parse(localStorage.getItem(CLAVE_CARRITO) || '[]') || []; } catch (e) { CARRITO = []; }
    if (!Array.isArray(CARRITO)) CARRITO = [];
  }
  function guardarCarrito() { try { localStorage.setItem(CLAVE_CARRITO, JSON.stringify(CARRITO)); } catch (e) {} }
  function piezasCarrito() { return CARRITO.reduce(function (s, it) { return s + Number(it.cantidad || 0); }, 0); }
  function totalCarrito() { return CARRITO.reduce(function (s, it) { return s + it.precio * it.cantidad; }, 0); }
  function actualizarContador() {
    $$('.cart-count').forEach(function (el) { el.textContent = piezasCarrito(); el.classList.toggle('oculto', piezasCarrito() === 0); });
  }
  function agregarAlCarrito(grupo, codigo, cantidad) {
    var prod = POR_GRUPO.get(grupo); if (!prod) return;
    var pres = prod.presentaciones.find(function (p) { return p.codigo === codigo; }) || prod.presentaciones[0];
    var cant = Math.max(1, parseInt(cantidad, 10) || 1);
    var existente = CARRITO.find(function (it) { return it.codigo === pres.codigo; });
    if (existente) existente.cantidad += cant;
    else CARRITO.push({ grupo: grupo, codigo: pres.codigo, nombre: prod.nombre, presentacion: pres.presentacion, precio: pres.precio, cantidad: cant, imagen: prod.imagen });
    guardarCarrito(); actualizarContador(); renderCarrito(); abrirCarrito(); toast('Agregado al carrito: ' + prod.nombre + (pres.presentacion ? ' · ' + pres.presentacion : ''));
  }
  function renderCarrito() {
    var cont = $('#cartItems'); if (!cont) return;
    if (!CARRITO.length) {
      cont.innerHTML = '<div class="cart-vacio">Tu carrito está vacío.<br><a class="link-flecha" href="tienda.html">Explora nuestros productos →</a></div>';
    } else {
      cont.innerHTML = CARRITO.map(function (it, i) {
        return '<div class="cart-item">' +
          '<img src="' + esc(it.imagen || 'images/logo-punta-arena.png') + '" alt="' + esc(it.nombre) + '" loading="lazy">' +
          '<div><h4>' + esc(it.nombre) + '</h4><div class="meta">' + esc(it.presentacion || '') + ' · ' + fmt(it.precio) + ' c/u</div>' +
          '<div class="fila"><span class="qty"><button type="button" data-accion="menos" data-i="' + i + '" aria-label="Quitar uno">−</button><span>' + it.cantidad + '</span><button type="button" data-accion="mas" data-i="' + i + '" aria-label="Agregar uno">+</button></span>' +
          '<strong>' + fmt(it.precio * it.cantidad) + '</strong></div>' +
          '<button type="button" class="quitar" data-accion="quitar" data-i="' + i + '">Quitar</button></div></div>';
      }).join('');
    }
    var total = totalCarrito();
    var sub = $('#cartSubtotal'); if (sub) sub.textContent = fmt(total);
    var btn = $('#btnPedir'); if (btn) { btn.disabled = !CARRITO.length; btn.textContent = CARRITO.length ? 'Pedir por WhatsApp · ' + fmt(total) : 'Pedir por WhatsApp'; }
    var envio = $('#cartEnvio');
    if (envio) {
      if (CONFIG && CONFIG.envioGratisDesde && total >= CONFIG.envioGratisDesde) envio.innerHTML = '🎉 ¡Tu pedido tiene <strong>envío gratis</strong> en ' + esc(CONFIG.ciudad || 'Querétaro') + '!';
      else if (CONFIG && CONFIG.envioGratisDesde) envio.textContent = (CONFIG.envioTexto || 'Envío gratis en Querétaro') + '. Te faltan ' + fmt(CONFIG.envioGratisDesde - total) + ' para envío gratis.';
      else envio.textContent = CONFIG && CONFIG.envioTexto || '';
    }
  }
  function abrirCarrito() { var d = $('#cartDrawer'), o = $('#overlay'); if (d) d.classList.add('open'); if (o) o.classList.add('open'); document.body.style.overflow = 'hidden'; }
  function cerrarCarrito() { var d = $('#cartDrawer'), o = $('#overlay'); if (d) d.classList.remove('open'); if (o) o.classList.remove('open'); document.body.style.overflow = ''; }

  function mensajePedido() {
    var lineas = ['Hola Punta Arena 👋 Quiero hacer este pedido:', ''];
    CARRITO.forEach(function (it) {
      lineas.push('• ' + it.cantidad + ' × ' + it.nombre + (it.presentacion ? ' — ' + it.presentacion : '') + ' — ' + fmt(it.precio) + ' c/u = ' + fmt(it.precio * it.cantidad));
    });
    var total = totalCarrito();
    lineas.push('', 'Total: ' + fmt(total));
    if (CONFIG && CONFIG.envioGratisDesde && total >= CONFIG.envioGratisDesde) lineas.push('Envío: gratis en ' + (CONFIG.ciudad || 'Querétaro') + ' 🎉');
    var nombre = ($('#clienteNombre') || {}).value || '';
    var tel = ($('#clienteTelefono') || {}).value || '';
    var entrega = ($('#tipoEntrega') || {}).value || '';
    var direccion = ($('#clienteDireccion') || {}).value || '';
    var notas = ($('#clienteNotas') || {}).value || '';
    if (nombre.trim()) lineas.push('Nombre: ' + nombre.trim());
    if (tel.trim()) lineas.push('Teléfono: ' + tel.trim());
    if (entrega) lineas.push('Entrega: ' + entrega);
    if (direccion.trim()) lineas.push('Dirección / colonia: ' + direccion.trim());
    if (notas.trim()) lineas.push('Notas: ' + notas.trim());
    return lineas.join('\n');
  }

  function pedirPorWhatsApp() {
    if (!CARRITO.length) return;
    var texto = mensajePedido();
    var num = String((CONFIG && CONFIG.whatsapp) || '').replace(/\D/g, '');
    if (num) { window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(texto), '_blank', 'noopener'); return; }
    var aviso = $('#avisoPedido'), area = $('#pedidoTexto');
    if (aviso && area) {
      area.value = texto; aviso.classList.remove('oculto');
      area.focus(); area.select();
      try { navigator.clipboard.writeText(texto); toast('Pedido copiado. El WhatsApp estará activo muy pronto; guárdalo y envíanoslo por Instagram o correo.'); }
      catch (e) { toast('WhatsApp próximamente. Copia tu pedido y envíanoslo por Instagram o correo.'); }
    }
  }

  function contactarWhatsApp(mensaje) {
    var num = String((CONFIG && CONFIG.whatsapp) || '').replace(/\D/g, '');
    if (num) { window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(mensaje), '_blank', 'noopener'); return; }
    var listo = function () { toast('WhatsApp del negocio próximamente. Copiamos tu mensaje: envíanoslo por Instagram o correo.'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(mensaje).then(listo).catch(listo); else listo();
  }

  /* ---------------- Render de productos ---------------- */
  function tarjetaProducto(p) {
    var badge = p.tieneOferta ? '<span class="badge">Oferta</span>' : (p.destacado ? '<span class="badge badge-arena">Favorito</span>' : '');
    var desc = (p.descripcionLarga || '').split('\n')[0];
    return '<article class="producto-card">' +
      '<a class="producto-foto" href="producto.html?grupo=' + encodeURIComponent(p.grupo) + '" aria-label="' + esc(p.nombre) + '">' +
      '<img src="' + esc(p.imagen) + '" alt="' + esc(p.nombre) + '" loading="lazy">' + badge + '</a>' +
      '<div class="producto-info"><span class="producto-cat">' + esc(p.categoria) + '</span>' +
      '<h3><a href="producto.html?grupo=' + encodeURIComponent(p.grupo) + '">' + esc(p.nombre) + '</a></h3>' +
      '<p class="producto-desc">' + esc(desc) + '</p>' +
      '<div class="producto-pie"><span class="precio"><small>Desde</small> ' + fmt(p.precioMin) + '</span>' +
      '<a class="btn btn-primario btn-chico" href="producto.html?grupo=' + encodeURIComponent(p.grupo) + '">Comprar</a></div></div></article>';
  }

  function tarjetaBebida(b) {
    var mensaje = 'Hola Punta Arena 👋 Quiero que me avisen cuando estén disponibles las bebidas sin alcohol (me interesa: ' + b.nombre + ').';
    return '<article class="bebida-card" style="--bebida-color:' + esc(b.color || '#1f8ba3') + '">' +
      '<div class="bebida-emoji">' + b.emoji + '</div>' +
      '<span class="badge badge-arena" style="position:static;align-self:flex-start">Muy pronto</span>' +
      '<h3>' + esc(b.nombre) + '</h3><p>' + esc(b.descripcion) + '</p>' +
      (b.ingredientes ? '<p class="ingredientes"><strong>Ingredientes:</strong> ' + esc(b.ingredientes) + '</p>' : '') +
      '<button type="button" class="btn btn-primario btn-chico" data-aviso-bebida="' + esc(mensaje) + '">Avísame cuando esté</button></article>';
  }

  function renderBebidas(selector, conNotas) {
    var cont = $(selector); if (!cont) return;
    var bebidas = (BEBIDAS && BEBIDAS.refrescantes) || [];
    var html = bebidas.map(tarjetaBebida).join('');
    if (conNotas && BEBIDAS && (BEBIDAS.relajantes || []).length) {
      html += '<div class="bebidas-nota"><strong>También muy pronto · Relajantes (infusiones y tisanas):</strong> ' + BEBIDAS.relajantes.map(esc).join(' · ') + '</div>';
    }
    if (conNotas && BEBIDAS && (BEBIDAS.combos || []).length) {
      html += '<div class="bebidas-nota"><strong>Próximamente, combos con bebidas:</strong> ' + BEBIDAS.combos.map(function (c) { return '<span class="combo-chip">' + esc(c) + '</span>'; }).join('') + '</div>';
    }
    cont.innerHTML = html || '<div class="cargando">Muy pronto tendremos bebidas de autor sin alcohol.</div>';
  }

  function pintarLista(selector, lista) {
    var cont = $(selector); if (!cont) return;
    cont.innerHTML = lista.length ? lista.map(tarjetaProducto).join('') : '<div class="cargando">Pronto tendremos productos aquí.</div>';
  }

  function initHome() {
    var destacados = PRODUCTOS.filter(function (p) { return p.destacado; });
    if (destacados.length < 4) destacados = PRODUCTOS.slice(0, 8);
    pintarLista('#productosDestacados', destacados.slice(0, 10));
    pintarLista('#productosFrutas', PRODUCTOS.filter(function (p) { return p.categoria === 'Frutas deshidratadas'; }).slice(0, 10));
    pintarLista('#productosCarne', PRODUCTOS.filter(function (p) { return p.categoria === 'Carne seca'; }).slice(0, 4));
    renderBebidas('#bebidasPlaceholders', true);
    var total = $('#totalProductos'); if (total) total.textContent = PRODUCTOS.length + ' productos';
    // Enlace de colecciones a la tienda
    $$('[data-cat-link]').forEach(function (a) { a.setAttribute('href', 'tienda.html?cat=' + encodeURIComponent(a.getAttribute('data-cat-link'))); });
  }

  function initTienda() {
    var params = new URLSearchParams(location.search);
    var estado = { cat: params.get('cat') || '', q: params.get('q') || '', orden: 'relevancia' };
    var chips = $('#chipsCategorias');
    var cats = (CONFIG && CONFIG.categorias) || [];
    function pintarChips() {
      chips.innerHTML = '<button type="button" class="chip' + (!estado.cat ? ' activo' : '') + '" data-cat="">Todos</button>' +
        cats.map(function (c) { return '<button type="button" class="chip' + (estado.cat === c ? ' activo' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>'; }).join('');
    }
    function aplicar() {
      var q = estado.q.trim().toLowerCase();
      var lista = PRODUCTOS.filter(function (p) {
        if (estado.cat && p.categoria !== estado.cat) return false;
        if (q && (p.nombre + ' ' + p.categoria + ' ' + p.descripcionLarga).toLowerCase().indexOf(q) < 0) return false;
        return true;
      });
      if (estado.orden === 'precio-asc') lista.sort(function (a, b) { return a.precioMin - b.precioMin; });
      if (estado.orden === 'precio-desc') lista.sort(function (a, b) { return b.precioMin - a.precioMin; });
      if (estado.orden === 'nombre') lista.sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
      var grid = $('#gridTienda'); var cont = $('#conteoResultados');
      var esBebidas = estado.cat === 'Bebidas sin alcohol';
      if (!lista.length && esBebidas && !q) {
        renderBebidas('#gridTienda', true);
        cont.textContent = 'Bebidas de autor sin alcohol · muy pronto (' + ((BEBIDAS.refrescantes || []).length) + ' sabores)';
      } else if (!lista.length) {
        grid.innerHTML = '<div class="sin-resultados" style="grid-column:1/-1"><h3>No encontramos productos</h3><p>Prueba con otra palabra o revisa todas las categorías.</p><button type="button" class="btn btn-primario btn-chico" id="limpiarFiltros">Ver todo</button></div>';
        cont.textContent = '0 productos';
        var limpiar = $('#limpiarFiltros'); if (limpiar) limpiar.addEventListener('click', function () { estado.cat = ''; estado.q = ''; estado.orden = 'relevancia'; var inp = $('#buscarTienda'); if (inp) inp.value = ''; var ord = $('#ordenTienda'); if (ord) ord.value = 'relevancia'; pintarChips(); aplicar(); });
      } else {
        grid.innerHTML = lista.map(tarjetaProducto).join('');
        if (q) {
          var textoQ = q;
          cont.innerHTML = 'Mostrando ' + lista.length + ' producto(s) para «' + esc(textoQ) + '»' + (esBebidas ? ' · <em>Bebidas: muy pronto</em>' : '');
        } else {
          cont.textContent = 'Mostrando ' + lista.length + ' producto(s)' + (estado.cat ? ' de ' + estado.cat : '');
        }
      }
    }
    pintarChips();
    var inp = $('#buscarTienda'); if (inp) inp.value = estado.q;
    var busq = $('#formBuscarTienda');
    function setQ(v) { estado.q = v; aplicar(); }
    if (busq) busq.addEventListener('submit', function (e) { e.preventDefault(); setQ(inp ? inp.value : ''); });
    if (inp) inp.addEventListener('input', function () { setQ(inp.value); });
    var ord = $('#ordenTienda'); if (ord) ord.addEventListener('change', function () { estado.orden = ord.value; aplicar(); });
    chips.addEventListener('click', function (e) {
      var b = e.target.closest('[data-cat]'); if (!b) return;
      estado.cat = b.getAttribute('data-cat'); pintarChips(); aplicar();
      var url = new URL(location.href); if (estado.cat) url.searchParams.set('cat', estado.cat); else url.searchParams.delete('cat'); history.replaceState(null, '', url);
    });
    aplicar();
  }

  function initProducto() {
    var cont = $('#detalleProducto'); if (!cont) return;
    var grupo = new URLSearchParams(location.search).get('grupo');
    var p = POR_GRUPO.get(grupo);
    if (!p) { cont.innerHTML = '<div class="sin-resultados" style="grid-column:1/-1"><h3>Producto no encontrado</h3><p>Puede que ya no esté disponible. Mira el catálogo completo.</p><a class="btn btn-primario" href="tienda.html">Ir a la tienda</a></div>'; return; }
    var seleccion = 1; // por defecto la segunda presentación (si existe) o la primera
    var presSel = p.presentaciones[Math.min(1, p.presentaciones.length - 1)];
    document.title = p.nombre + ' · ' + CONFIG.marca;
    var miga = $('#migaNombre'); if (miga) miga.textContent = p.nombre;
    var descripcion = esc(p.descripcionLarga || p.descripcion);
    cont.innerHTML =
      '<div class="galeria"><div class="galeria-principal"><img id="imgProducto" src="' + esc(p.imagen) + '" alt="' + esc(p.nombre) + '"></div>' +
      '<div class="galeria-mini"><span>📦 ' + p.presentaciones.length + ' presentaciones</span><span>🌿 Producto artesanal</span><span>💬 Pedido por WhatsApp</span></div></div>' +
      '<div class="ficha"><span class="cat">' + esc(p.categoria) + '</span><h1>' + esc(p.nombre) + '</h1>' +
      '<p class="descripcion">' + descripcion + '</p>' +
      '<div class="ficha-precio"><span id="precioFicha" class="precio"></span><span id="precioAntesFicha" class="precio-antes oculto"></span><span id="etiquetaOferta" class="badge oculto" style="position:static">Oferta</span></div>' +
      '<div class="ficha-nota" id="notaFicha"></div>' +
      '<div class="bloque-etiqueta"><span>Elige tu presentación</span><span id="stockFicha" class="nota"></span></div>' +
      '<div class="presentaciones" id="presentaciones"></div>' +
      '<div class="compra-fila"><div class="qty-grande"><button type="button" id="menosQty" aria-label="Restar">−</button><span id="qtyValor">1</span><button type="button" id="masQty" aria-label="Sumar">+</button></div>' +
      '<button type="button" class="btn btn-primario" id="btnAgregar">Agregar al carrito</button>' +
      '<button type="button" class="btn btn-wa" id="btnComprarWa">Pedir por WhatsApp</button></div>' +
      '<div class="confianza"><div><b>Hecho en casa</b>Lotes pequeños y fruta seleccionada</div><div><b>Pedidos por WhatsApp</b>Te confirmamos disponibilidad y entrega</div><div><b>Envío gratis</b>En ' + esc(CONFIG.ciudad || 'Querétaro') + ' desde ' + fmt(CONFIG.envioGratisDesde || 1250) + '</div></div></div>';

    var presCont = $('#presentaciones');
    function pintarPres() {
      presCont.innerHTML = p.presentaciones.map(function (pr) {
        return '<button type="button" class="pres-btn' + (pr.codigo === presSel.codigo ? ' activo' : '') + '" data-codigo="' + esc(pr.codigo) + '"><b>' + esc(pr.presentacion || 'Única') + '</b><small>' + fmt(pr.precio) + '</small></button>';
      }).join('');
    }
    function pintarPrecio() {
      $('#precioFicha').textContent = fmt(presSel.precio);
      var antes = $('#precioAntesFicha'); var etiq = $('#etiquetaOferta');
      if (presSel.enOferta) { antes.textContent = fmt(presSel.precioAntes); antes.classList.remove('oculto'); etiq.classList.remove('oculto'); }
      else { antes.classList.add('oculto'); etiq.classList.add('oculto'); }
      $('#notaFicha').textContent = 'Precio por ' + (presSel.presentacion || 'pieza') + '. ' + (presSel.enOferta ? 'Precio de oferta vigente hoy.' : 'Precio vigente.') + ' Stock aproximado: ' + presSel.stock + '.';
      $('#stockFicha').textContent = presSel.presentacion || '';
    }
    presCont.addEventListener('click', function (e) {
      var b = e.target.closest('.pres-btn'); if (!b) return;
      var code = b.getAttribute('data-codigo');
      var pr = p.presentaciones.find(function (x) { return x.codigo === code; }); if (!pr) return;
      presSel = pr; pintarPres(); pintarPrecio();
    });
    var qty = 1;
    $('#menosQty').addEventListener('click', function () { qty = Math.max(1, qty - 1); $('#qtyValor').textContent = qty; });
    $('#masQty').addEventListener('click', function () { qty = Math.min(99, qty + 1); $('#qtyValor').textContent = qty; });
    $('#btnAgregar').addEventListener('click', function () { agregarAlCarrito(p.grupo, presSel.codigo, qty); });
    $('#btnComprarWa').addEventListener('click', function () { agregarAlCarrito(p.grupo, presSel.codigo, qty); });
    pintarPres(); pintarPrecio();

    // Relacionados
    var rel = $('#relacionados'); var secRel = $('#seccionRelacionados');
    if (rel) {
      var otros = PRODUCTOS.filter(function (x) { return x.categoria === p.categoria && x.grupo !== p.grupo; }).slice(0, 6);
      if (!otros.length) otros = PRODUCTOS.filter(function (x) { return x.grupo !== p.grupo; }).slice(0, 6);
      if (otros.length) { rel.innerHTML = otros.map(tarjetaProducto).join(''); } else if (secRel) { secRel.classList.add('oculto'); }
    }
  }

  /* ---------------- Eventos comunes ---------------- */
  function toast(msg) {
    var t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('visible');
    clearTimeout(t._timer); t._timer = setTimeout(function () { t.classList.remove('visible'); }, 3200);
  }

  function initComun() {
    // Año y datos de configuración en el DOM
    $$('[data-anio]').forEach(function (e) { e.textContent = new Date().getFullYear(); });
    $$('[data-config-texto]').forEach(function (e) {
      var k = e.getAttribute('data-config-texto');
      if (CONFIG && CONFIG[k] != null && CONFIG[k] !== '') e.textContent = CONFIG[k];
    });
    $$('[data-config-href]').forEach(function (e) {
      var k = e.getAttribute('data-config-href');
      if (CONFIG && CONFIG[k]) { e.setAttribute('href', CONFIG[k]); if (k === 'mapsUrl') { e.setAttribute('target', '_blank'); e.setAttribute('rel', 'noopener'); } }
    });
    $$('[data-config-src]').forEach(function (e) {
      var k = e.getAttribute('data-config-src');
      if (CONFIG && CONFIG[k]) e.setAttribute('src', CONFIG[k]);
    });
    var anuncio = $('#textoEnvio'); if (anuncio && CONFIG.envioTexto) anuncio.innerHTML = CONFIG.envioTexto.replace(/\$[\d,\.]+/, '<strong>' + (CONFIG.envioTexto.match(/\$[\d,\.]+/) || [''])[0] + '</strong>');
    // Menú móvil
    var toggle = $('#menuToggle'), nav = $('#navBar');
    if (toggle && nav) toggle.addEventListener('click', function () { nav.classList.toggle('abierto'); });
    $$('.nav-list > li > a').forEach(function (a) {
      a.addEventListener('click', function (e) {
        if (window.innerWidth <= 820 && a.parentElement.querySelector('.submenu')) { e.preventDefault(); a.parentElement.classList.toggle('abierto'); }
      });
    });
    // Buscador del header
    var formH = $('#formBuscarHeader');
    if (formH) formH.addEventListener('submit', function (e) { e.preventDefault(); var v = ($('#buscarHeader') || {}).value || ''; location.href = 'tienda.html' + (v.trim() ? '?q=' + encodeURIComponent(v.trim()) : ''); });
    // Carrito
    $$('[data-abrir-carrito]').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); renderCarrito(); abrirCarrito(); }); });
    $$('[data-cerrar-carrito]').forEach(function (b) { b.addEventListener('click', cerrarCarrito); });
    var items = $('#cartItems');
    if (items) items.addEventListener('click', function (e) {
      var b = e.target.closest('[data-accion]'); if (!b) return;
      var i = parseInt(b.getAttribute('data-i'), 10); var acc = b.getAttribute('data-accion'); if (!CARRITO[i]) return;
      if (acc === 'mas') CARRITO[i].cantidad++;
      if (acc === 'menos') CARRITO[i].cantidad--;
      if (acc === 'quitar') CARRITO[i].cantidad = 0;
      CARRITO = CARRITO.filter(function (it) { return it.cantidad > 0; });
      guardarCarrito(); actualizarContador(); renderCarrito();
    });
    var btnPedir = $('#btnPedir'); if (btnPedir) btnPedir.addEventListener('click', pedirPorWhatsApp);
    var btnCopiar = $('#btnCopiarPedido'); if (btnCopiar) btnCopiar.addEventListener('click', function () {
      var area = $('#pedidoTexto'); if (!area) return; area.select();
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(area.value).then(function () { toast('Pedido copiado.'); }).catch(function () { try { document.execCommand('copy'); toast('Pedido copiado.'); } catch (e) {} });
      else { try { document.execCommand('copy'); toast('Pedido copiado.'); } catch (e) {} }
    });
    // Botones de WhatsApp genéricos
    $$('[data-wa]').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); contactarWhatsApp(b.getAttribute('data-wa')); }); });
    // Avisos de bebidas (delegado)
    document.addEventListener('click', function (e) {
      var b = e.target.closest('[data-aviso-bebida]'); if (b) contactarWhatsApp(b.getAttribute('data-aviso-bebida'));
    });
    // Newsletter
    var formSus = $('#formSuscripcion');
    if (formSus) formSus.addEventListener('submit', function (e) {
      e.preventDefault(); var email = ($('#emailSuscripcion') || {}).value || '';
      if (!email.trim()) return;
      contactarWhatsApp('Hola Punta Arena 👋 Quiero unirme a su comunidad y recibir novedades y ofertas. Mi correo es: ' + email.trim());
      formSus.reset();
    });
    // Contacto
    var formCont = $('#formContacto');
    if (formCont) formCont.addEventListener('submit', function (e) {
      e.preventDefault();
      var nombre = ($('#contactoNombre') || {}).value || ''; var contacto = ($('#contactoDato') || {}).value || ''; var mensaje = ($('#contactoMensaje') || {}).value || '';
      if (!nombre.trim() || !mensaje.trim()) { toast('Escribe tu nombre y tu mensaje.'); return; }
      var texto = 'Hola Punta Arena 👋 Soy ' + nombre.trim() + (contacto.trim() ? ' (' + contacto.trim() + ')' : '') + '.\n\n' + mensaje.trim();
      var num = String((CONFIG && CONFIG.whatsapp) || '').replace(/\D/g, '');
      if (num) { window.open('https://wa.me/' + num + '?text=' + encodeURIComponent(texto), '_blank', 'noopener'); return; }
      var area = $('#resultadoContacto');
      if (area) { area.classList.remove('oculto'); var t = $('#textoContacto'); if (t) t.value = texto; try { navigator.clipboard.writeText(texto); } catch (errEx) {} toast('WhatsApp del negocio próximamente. Copiamos tu mensaje para que lo envíes por correo o Instagram.'); }
    });
    // Cookies
    var cookie = $('#cookieBanner');
    try { if (localStorage.getItem('puntaArenaCookies') === '1' && cookie) cookie.classList.add('oculto'); } catch (e) {}
    $$('[data-cookie]').forEach(function (b) { b.addEventListener('click', function () { try { localStorage.setItem('puntaArenaCookies', '1'); } catch (e) {} if (cookie) cookie.classList.add('oculto'); }); });
    // Año dinámico del pie
    $$('[data-fuente]').forEach(function (el) { el.textContent = ''; });
  }

  async function init() {
    cargarCarrito();
    try { await cargarConfig(); } catch (e) { CONFIG = { marca: 'Punta Arena', ciudad: 'Querétaro', categorias: [], envioGratisDesde: 1250 }; }
    await cargarBebidas();
    try { await cargarCatalogo(); } catch (e) { PRODUCTOS = []; }
    initComun();
    actualizarContador(); renderCarrito();
    var pagina = document.body.getAttribute('data-page') || '';
    if (pagina === 'home') initHome();
    else if (pagina === 'tienda') initTienda();
    else if (pagina === 'producto') initProducto();
    // pequeño indicador de origen (para depuración)
    document.documentElement.setAttribute('data-fuente-catalogo', ULTIMA_FUENTE || 'ninguna');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
