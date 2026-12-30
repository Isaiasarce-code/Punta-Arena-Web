# Punta Arena — Tienda en línea

Sitio estático (HTML + CSS + JavaScript, sin servidor) para **Punta Arena · bebidas & garnituras**: fruta deshidratada, carne seca y muy pronto bebidas de autor sin alcohol. El diseño y las secciones están inspirados en la estructura de tiendas gourmet como panache.mx.

## Cómo funcionan los precios (vinculados al punto de venta)
```
POS (SQLite, fuente de verdad)  →  Google Sheets (hoja pública de solo lectura)  →  esta página web
```
- Cada vez que guardas un producto, precio, oferta, foto o descripción en el **POS → Inventario** (o pulsas **Tienda web → Publicar catálogo ahora**), el POS escribe todo el catálogo en la pestaña `Catalogo` de la hoja **Punta Arena — Catálogo Web**.
- Esta página lee esa hoja en vivo (`data/config.json` → `sheetCsvUrl`) y muestra **los mismos precios** del POS, incluidas las ofertas activas del día.
- Si la hoja no está disponible (sin internet o Google caído), usa el respaldo local `data/catalogo.json` (generado con `punto-de-venta/scripts/exportar_catalogo_web.py`).

## Funciones
- Portada con barra de anuncio de envío gratis, hero, colecciones, favoritos, carne seca, bebidas (próximamente), frutas, promociones y comunidad.
- **Tienda** con filtros por categoría, búsqueda y ordenamiento.
- **Ficha de producto** con selector de presentaciones (50 g, 125 g, 250 g, 500 g, 1 kg), precio y oferta en vivo, cantidad, relacionados.
- **Carrito lateral** con cantidades, total, progreso de envío gratis y datos para entrega.
- **Pedido por WhatsApp**: arma el mensaje completo con productos, total y datos del cliente. Mientras no hay número configurado (`whatsapp: ""`), muestra el pedido listo para copiar (y lo copia al portapapeles).
- Páginas **Nosotros**, **Contacto** y **Envíos y políticas**; aviso de cookies; diseño responsivo (celular, tablet y escritorio).

## Configuración (`data/config.json`)
| Campo | Para qué sirve |
| --- | --- |
| `whatsapp` | Número del negocio a 10 dígitos (México) o con lada 52. **Déjalo vacío mientras llega el celular**; cuando lo tengas, escribe el número y el botón abrirá WhatsApp con el pedido. |
| `instagram`, `facebook` | URLs de las redes del negocio (cuando existan). |
| `email` | Correo de contacto. |
| `direccion`, `horario` | Datos del local (por confirmar). |
| `envioGratisDesde`, `envioTexto` | Monto y texto de la barra de envío gratis. |
| `sheetCsvUrl` | URL CSV pública de la hoja de Google (export). |
| `categorias` | Orden de las categorías en filtros y menús. |

## Estructura
```
index.html · tienda.html · producto.html · nosotros.html · contacto.html · politicas.html
css/estilos.css        Estilos (paleta teal/arena de Punta Arena, tipografías Fraunces + Poppins)
js/app.js              Catálogo (Google Sheets + respaldo), carrito (localStorage) y pedido por WhatsApp
data/config.json       Configuración de la tienda
data/catalogo.json     Respaldo del catálogo (125 SKUs agrupados en 25 productos)
images/                Fotos de productos del catálogo original + logo e icono de Punta Arena
```

## Publicación
El sitio se publica con **GitHub Pages** en: **https://isaiasarce-code.github.io/Punta-Arena-Web/**
Para actualizar el sitio: haz commit y push a la rama `main` de este repositorio. Para actualizar **precios**, no hace falta tocar el sitio: edítalos en el POS (se publican solos en la hoja de Google).

## Pendientes / siguientes pasos
- Escribir el número de **WhatsApp** real en `data/config.json` cuando llegue el celular.
- Poner dirección, horario, Instagram y Facebook reales.
- Agregar fotos y catálogo de las bebidas sin alcohol (hoy son tarjetas de "Muy pronto").
- Revisar precios y costos del catálogo importado (los precios vienen del CSV del repo `Catalogo`; los costos están en 0 en el POS hasta capturarlos).
- Dominio propio (ej. `puntaarena.mx`) cuando se decida.
