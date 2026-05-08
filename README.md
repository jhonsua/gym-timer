# Gym Timer — PWA

App web minimalista (PWA) para controlar tu entrenamiento de gym: calentamiento, ejercicio y descanso entre series.

## Cómo correr la app

Es HTML + CSS + JS puros. No hay build, no hay dependencias.

### Opción 1 — servidor local (recomendado)

```bash
cd "/Volumes/SSD JHON SUA/Appgym"
python3 -m http.server 5050
# Abre http://127.0.0.1:5050 en el navegador
```

> Para que funcione el Service Worker (offline + instalación PWA) la app **debe servirse por HTTP**, no abrirla con `file://`.

### Opción 2 — desplegar gratis

Sube la carpeta tal cual a:
- **GitHub Pages** (subir a un repo y activar Pages)
- **Netlify Drop** (arrastra la carpeta a https://app.netlify.com/drop)
- **Vercel** (`vercel deploy`)
- **Cloudflare Pages**

Una vez online (HTTPS), Chrome/Safari móvil te ofrecen "Añadir a pantalla de inicio" → queda como app nativa, funciona offline.

## Cómo funciona

| Sección | Qué hace |
|---|---|
| **Tiempo total de sesión** | Suma de ejercicio + descanso. Cuenta series. |
| **Calentamiento** | Cuenta atrás de 5 / 7 / 10 min con anillo animado. Suena al terminar. |
| **Ejercicio** | Botón único con tres estados: `Empezar` → `Terminar serie` → `Descansando` → `Empezar siguiente`. |
| **Descanso** | Inicia automáticamente al pulsar "Terminar serie". El botón queda bloqueado hasta cumplir el mínimo configurado (por defecto 2 min). Si te pasas, el cronómetro sigue contando y muestra el extra (`+00:23 extra`). |
| **Series** | Historial con tiempo de cada serie y descanso. |
| **Ajustes** | Cambiar el descanso mínimo (15s — 10min, paso de 15s), sonido, vibración. |

### Estados internos

```
IDLE → WARMUP → IDLE
IDLE → WORK → REST (mín. no cumplido) → READY (mín. cumplido) → WORK → REST → READY → ...
```

### Atajos de teclado

- **Espacio** → acción primaria (empezar / terminar / siguiente).
- **Esc** → cerrar ajustes.

### Persistencia

Sesión y ajustes se guardan en `localStorage`. Si cierras la pestaña en mitad de una serie, se conservan los datos al volver (puedes terminar la sesión desde el botón "Terminar sesión").

## Estructura

```
Appgym/
├── index.html              # Estructura
├── styles.css              # Diseño minimalista, paleta opaca, animaciones
├── app.js                  # Máquina de estados + loop de RAF
├── manifest.webmanifest    # PWA manifest
├── sw.js                   # Service worker (cache offline-first)
├── icons/
│   ├── icon.svg            # Icono vectorial (anillo + mancuerna)
│   ├── icon-192.png
│   └── icon-512.png
└── README.md
```

## Paleta

| Token | Color | Uso |
|---|---|---|
| `--bg` | `#16181b` | Fondo |
| `--surface` | `#1f2327` | Tarjetas |
| `--sage` | `#94a78f` | Accent primario / ejercicio |
| `--warm` | `#c69b7b` | Descanso |
| `--teal` | `#7fb8a3` | Listo / completado |
| `--text` | `#e8e6e1` | Texto principal |
| `--text-muted` | `#8d9197` | Texto secundario |

Sin neón. Sin saturación alta. Todos los colores son apagados/desaturados.

## Animaciones

- Pulso suave en el indicador de marca y en el botón "READY" cuando termina el descanso.
- Anillo SVG con `stroke-dashoffset` para el calentamiento.
- Transiciones de color/border en la tarjeta de ejercicio según el estado.
- Slide-in de cada serie nueva en el historial.
- Respeta `prefers-reduced-motion`.

## ¿Por qué no Flutter?

Para una app de un único pantallazo con cronómetros, una PWA HTML/CSS/JS:
- Pesa <50 KB total (Flutter Web compilado pesa ~2 MB mínimo).
- Arranca instantáneo.
- No requiere build.
- Se instala igual de bien en Android e iOS desde el navegador.
- Es mucho más fácil de iterar (editar un archivo y recargar).

Si después quieres llevarla a Flutter para tener app nativa con notificaciones background, la lógica del estado (la máquina IDLE → WORK → REST → READY) se traduce literal a un `StateNotifier` o `Bloc`.
