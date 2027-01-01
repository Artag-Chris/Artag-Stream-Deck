# Lista de Compras y Mejoras — Infraestructura Artag

Lista viva de upgrades de hardware y red para el ecosistema (Proxmox VM104, PC Principal, Claro Box/Sala, Reloj StandBy y domótica local).

> Marca `[x]` cuando lo compres y anota modelo/precio real.

---

## Prioridad 1 — Rendimiento y Red Base

- [x] **RAM para el servidor Proxmox** *(pedida — llegada estimada: 12 de enero)*
  - *Por qué:* más margen para la **VM104** (`atiende`, `cv-harness`, `social-harness`, `doc-harness`) y futuros contenedores (**Home Assistant**, **Share Hub**, backups).
  - *Antes de comprar:* verificar tipo exacto (`DDR3` / `DDR4` / `DDR5`, `UDIMM` vs `SODIMM`), velocidad y slots libres en el nodo Proxmox.

- [x] **Switch Gigabit no administrado (5 u 8 puertos)** *(pedido)*
  - *Por qué:* cablear **PC principal**, **Proxmox**, **Claro Box (Moonlight)** y futura **torre vieja** sin depender de Wi‑Fi.
  - *Spec mínima:* `10/100/1000 Mbps` (Gigabit real), carcasa metálica idealmente (ej. TP-Link LS105G/TL-SG108 o similar).

- [ ] **Cables Ethernet Cat6 (x3–x5)**
  - *Por qué:* latencia mínima para **Moonlight / Sunshine**, **Proxmox** y **WoL** estable.
  - *Tip:* medir distancias exactas antes de comprar (ej. `1 m`, `2 m`, `5 m`, `10 m`).

- [ ] **HDMI Dummy Plug (4K @ 60Hz EDID)**
  - *Por qué:* permitir que el PC principal (o torre) entregue imagen virtual para **Sunshine / Moonlight** incluso con el monitor físico apagado.
  - *Spec mínima:* soporte `1080p60` y `4K60` (ej. chip EDID pasivo económico).

---

## Prioridad 2 — Domótica Local y Cuidado de Equipos

- [ ] **Enchufes inteligentes con medidor de energía (x2–x3)**
  - *Por qué:*
    - Cortar cargador del **celular reloj (StandBy)** al llegar al **80%** (evita que la batería se infle).
    - Medir consumo (W) y apagar monitores/torre vieja/accesorios con escenas (*"Me voy"*, *"Buenas noches"*).
  - *Qué buscar:* control **local** (Matter, TP-Link Tapo, Shelly o Sonoff compatibles con **Home Assistant**).

- [ ] **Cargador USB decente / cable corto para celular reloj**
  - *Por qué:* carga estable y segura sin recalentar la batería en uso continuo.

- [ ] **Soporte / base para celular reloj (o brazo/trípode)**
  - *Por qué:* dejar el celular dedicado en buen ángulo como reloj StandBy, luz ambiental o **cámara trasera remota / OBS**.

---

## Prioridad 3 — Ambiente, Control Físico y Backups

- [ ] **Tira LED o barra de luz RGB con control local (WLED / Matter)**
  - *Por qué:* luz ambiental real en el escritorio controlada por **HTTP local desde `pc-server`** (verde = agente listo, rojo = OBS en vivo, cálida = noche).

- [ ] **Botón físico inalámbrico (Zigbee / Wi‑Fi)**
  - *Por qué:* 1 toque para encender PC (WoL) / luz, doble toque para escena *"Buenas noches"*.

- [ ] **Disco / SSD adicional para backups (si se revive la torre vieja)**
  - *Por qué:* respaldar VMs de Proxmox, `Share Hub`, clips de cámaras y biblioteca/configs.

- [ ] **Hub USB con alimentación propia o teclado numérico USB extra** *(opcional)*
  - *Por qué:* usar el keypad físico para disparar **Macros** del Deck sin mirar la tablet.

---

## Antes de comprar: chequeos rápidos
- [ ] Revisar modelo y RAM máxima del equipo donde corre **Proxmox**.
- [ ] Revisar specs de la **torre vieja** al llegar a casa (CPU, RAM, GPU, discos, PSU) para definir su rol.
- [x] **Verificar si la Claro Box tiene puerto Ethernet y permite instalar Moonlight** *(Moonlight probado; caso **cerrado/en pausa** porque se mueve muy lento y no se priorizará por ahora)*
- [x] **Identificar marca/modelo de las 2 bocinas Bluetooth** *(2× `HF-634` funcionando en TWS estéreo + auto-switch en FxSound)*
