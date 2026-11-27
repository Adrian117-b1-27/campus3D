const vistaLogin = document.getElementById('vista-login');
const vistaPanel = document.getElementById('vista-panel');
const topbarAcciones = document.getElementById('topbar-acciones');
const loginError = document.getElementById('login-error');
const alertaPanel = document.getElementById('alerta-panel');
const listaAdmin = document.getElementById('lista-admin');
const listaModelos = document.getElementById('lista-modelos');

const fId = document.getElementById('f-id');
const fTipo = document.getElementById('f-tipo');
const fNombre = document.getElementById('f-nombre');
const fUbicacion = document.getElementById('f-ubicacion');
const fServicios = document.getElementById('f-servicios');
const fTelefono = document.getElementById('f-telefono');
const fCorreo = document.getElementById('f-correo');
const fHorario = document.getElementById('f-horario');
const fModelo = document.getElementById('f-modelo');
const fVistas = document.getElementById('f-vistas');
const fActivo = document.getElementById('f-activo');
const formTitulo = document.getElementById('form-titulo');

const modalQr = document.getElementById('modal-qr');
const qrTitulo = document.getElementById('qr-titulo');
const qrBaseUrl = document.getElementById('qr-base-url');
const qrUrlFinal = document.getElementById('qr-url-final');
const qrContenedor = document.getElementById('qr-contenedor');

let token = sessionStorage.getItem('admin_token') || '';
let editandoId = null;
let qrEspacioActual = null;

const VISTAS_POR_DEFECTO = [
  { id: 'exterior', nombre: 'Vista exterior', tipo: 'orbita' }
];

function mostrarAlerta(texto, esError = false) {
  alertaPanel.textContent = texto;
  alertaPanel.classList.toggle('error', esError);
  alertaPanel.classList.remove('oculto');
  setTimeout(() => alertaPanel.classList.add('oculto'), 5000);
}

async function apiFetch(url, opciones = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opciones.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { ...opciones, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') {
    cerrarSesionLocal();
    throw new Error('Sesión expirada. Inicia sesión nuevamente.');
  }
  if (!res.ok) throw new Error(data.error || 'Error en la operación');
  return data;
}

function cerrarSesionLocal() {
  token = '';
  sessionStorage.removeItem('admin_token');
  vistaPanel.classList.add('oculto');
  topbarAcciones.classList.add('oculto');
  vistaLogin.classList.remove('oculto');
}

function limpiarFormulario() {
  editandoId = null;
  formTitulo.textContent = 'Crear nuevo espacio';
  fId.value = '';
  fId.disabled = false;
  fTipo.value = 'Edificio';
  fNombre.value = '';
  fUbicacion.value = 'Campus principal, Universidad de Pamplona';
  fServicios.value = '';
  fTelefono.value = '';
  fCorreo.value = '';
  fHorario.value = '';
  fModelo.value = '';
  fVistas.value = JSON.stringify(VISTAS_POR_DEFECTO, null, 2);
  fActivo.checked = true;
}

function cargarEnFormulario(esp) {
  editandoId = esp.id;
  formTitulo.textContent = `Editando: ${esp.nombre}`;
  fId.value = esp.id;
  fId.disabled = true;
  fTipo.value = esp.tipo || 'Edificio';
  fNombre.value = esp.nombre || '';
  fUbicacion.value = esp.ubicacion || '';
  fServicios.value = (esp.servicios || []).join('\n');
  fTelefono.value = esp.telefono || '';
  fCorreo.value = esp.correo || '';
  fHorario.value = esp.horario || '';
  fModelo.value = esp.modelo || `${esp.id}.glb`;
  fVistas.value = JSON.stringify(
    esp.vistas && esp.vistas.length ? esp.vistas : VISTAS_POR_DEFECTO,
    null,
    2
  );
  fActivo.checked = !!esp.activo;
}

async function cargarLista() {
  const data = await apiFetch('/api/espacios');
  const espacios = data.espacios || [];
  listaAdmin.innerHTML = '';

  espacios.forEach((esp) => {
    const card = document.createElement('div');
    card.className = 'item-espacio';
    card.innerHTML = `
      <div class="item-top">
        <strong>${esp.nombre} (#${esp.id})</strong>
        <span class="estado-pill ${esp.activo ? 'on' : 'off'}">
          ${esp.activo ? 'Activo' : 'Desactivado'}
        </span>
      </div>
      <p class="item-meta">
        ${esp.tipo} · Modelo: ${esp.modelo} · Actualizado: ${esp.actualizado}
      </p>
      <div class="acciones-form">
        <button type="button" class="btn btn-sec btn-editar">Editar</button>
        <button type="button" class="btn btn-sec btn-toggle">
          ${esp.activo ? 'Desactivar' : 'Activar'}
        </button>
        <button type="button" class="btn btn-pri btn-qr">Código QR</button>
      </div>
    `;

    card.querySelector('.btn-editar').addEventListener('click', () => cargarEnFormulario(esp));
    card.querySelector('.btn-toggle').addEventListener('click', async () => {
      try {
        await apiFetch(`/api/espacios/${esp.id}/estado`, {
          method: 'PATCH',
          body: JSON.stringify({ activo: !esp.activo })
        });
        await cargarLista();
        mostrarAlerta('Estado actualizado. Pulsa "Publicar cambios (JSON)" para reflejarlo en el visor.');
      } catch (err) {
        mostrarAlerta(err.message, true);
      }
    });
    card.querySelector('.btn-qr').addEventListener('click', () => abrirModalQr(esp));
    listaAdmin.appendChild(card);
  });

  if (espacios.length > 0 && !editandoId) {
    cargarEnFormulario(espacios[0]);
  }
}

async function cargarModelos() {
  const data = await apiFetch('/api/modelos');
  const modelos = data.modelos || [];
  listaModelos.innerHTML = '';

  if (modelos.length === 0) {
    listaModelos.innerHTML = '<p class="item-meta">Aún no hay modelos .glb subidos en la base de datos.</p>';
    return;
  }

  modelos.forEach((m) => {
    const mb = (m.tamano / (1024 * 1024)).toFixed(2);
    const div = document.createElement('div');
    div.className = 'item-espacio';
    div.innerHTML = `
      <div class="item-top">
        <strong>${m.nombre}</strong>
        <span class="item-meta" style="margin:0;">${mb} MB · ${m.actualizado}</span>
      </div>
      <div class="acciones-form" style="margin-top:0.5rem;">
        <button type="button" class="btn btn-sec btn-usar">Asignar al formulario</button>
        <button type="button" class="btn btn-sec btn-del">Eliminar</button>
      </div>
    `;
    div.querySelector('.btn-usar').addEventListener('click', () => {
      fModelo.value = m.nombre;
      mostrarAlerta(`Modelo "${m.nombre}" asignado. Guarda el espacio y publica cambios.`);
    });
    div.querySelector('.btn-del').addEventListener('click', async () => {
      try {
        await apiFetch(`/api/modelos/${encodeURIComponent(m.nombre)}`, { method: 'DELETE' });
        await cargarModelos();
        mostrarAlerta(`Modelo "${m.nombre}" eliminado.`);
      } catch (err) {
        mostrarAlerta(err.message, true);
      }
    });
    listaModelos.appendChild(div);
  });
}

document.getElementById('form-modelo').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('input-glb');
  const archivo = input.files[0];
  if (!archivo) return;

  const nombreSeguro = archivo.name.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '-');
  if (!nombreSeguro.endsWith('.glb')) {
    mostrarAlerta('El archivo debe tener extensión .glb', true);
    return;
  }

  const btn = document.getElementById('btn-subir-glb');
  btn.disabled = true;
  btn.textContent = 'Subiendo...';

  try {
    const res = await fetch(`/api/modelos/${encodeURIComponent(nombreSeguro)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream'
      },
      body: archivo
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error subiendo el archivo');

    input.value = '';
    fModelo.value = nombreSeguro;
    await cargarModelos();
    mostrarAlerta(`¡Modelo "${nombreSeguro}" guardado en la base de datos!`);
  } catch (err) {
    mostrarAlerta(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Subir modelo .glb';
  }
});

function dibujarQr() {
  if (!qrEspacioActual) return;
  const base = qrBaseUrl.value.trim().replace(/\/+$/, '');
  const urlFinal = `${base}/visor.html#${qrEspacioActual.id}`;
  qrUrlFinal.textContent = urlFinal;
  qrContenedor.innerHTML = '';
  new QRCode(qrContenedor, {
    text: urlFinal,
    width: 220,
    height: 220
  });
}

function abrirModalQr(esp) {
  qrEspacioActual = esp;
  qrTitulo.textContent = `Código QR · ${esp.nombre}`;
  if (!qrBaseUrl.value) qrBaseUrl.value = window.location.origin;
  dibujarQr();
  modalQr.classList.remove('oculto');
}

qrBaseUrl.addEventListener('input', dibujarQr);

document.getElementById('btn-copiar-url').addEventListener('click', async () => {
  await navigator.clipboard.writeText(qrUrlFinal.textContent);
  mostrarAlerta('Enlace copiado al portapapeles.');
});

document.getElementById('btn-descargar-qr').addEventListener('click', () => {
  const canvas = qrContenedor.querySelector('canvas');
  const img = qrContenedor.querySelector('img');
  const dataUrl = canvas ? canvas.toDataURL('image/png') : img?.src;
  if (!dataUrl || !qrEspacioActual) return;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `qr-${qrEspacioActual.id}.png`;
  link.click();
});

document.getElementById('btn-cerrar-qr').addEventListener('click', () => {
  modalQr.classList.add('oculto');
});

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.classList.add('oculto');
  try {
    const res = await apiFetch('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        usuario: document.getElementById('login-user').value.trim(),
        password: document.getElementById('login-pass').value
      })
    });
    token = res.token;
    sessionStorage.setItem('admin_token', token);
    await entrarAlPanel();
  } catch (err) {
    loginError.textContent = err.message;
    loginError.classList.remove('oculto');
  }
});

document.getElementById('form-espacio').addEventListener('submit', async (e) => {
  e.preventDefault();
  let vistasParseadas = [];
  try {
    vistasParseadas = JSON.parse(fVistas.value || '[]');
    if (!Array.isArray(vistasParseadas)) throw new Error();
  } catch {
    mostrarAlerta('El campo "Puntos de recorrido 3D" debe ser un JSON válido (lista []).', true);
    return;
  }

  const payload = {
    id: fId.value.trim().toLowerCase(),
    nombre: fNombre.value.trim(),
    tipo: fTipo.value,
    ubicacion: fUbicacion.value.trim(),
    servicios: fServicios.value
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    telefono: fTelefono.value.trim(),
    correo: fCorreo.value.trim(),
    horario: fHorario.value.trim(),
    modelo: fModelo.value.trim().toLowerCase(),
    activo: fActivo.checked,
    vistas: vistasParseadas
  };

  try {
    if (editandoId) {
      await apiFetch(`/api/espacios/${editandoId}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      mostrarAlerta('Espacio guardado en la BD. Recuerda pulsar "Publicar cambios (JSON)".');
    } else {
      await apiFetch('/api/espacios', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      editandoId = payload.id;
      fId.disabled = true;
      mostrarAlerta('Nuevo espacio creado en la BD. Recuerda pulsar "Publicar cambios (JSON)".');
    }
    await cargarLista();
  } catch (err) {
    mostrarAlerta(err.message, true);
  }
});

document.getElementById('btn-publicar').addEventListener('click', async () => {
  try {
    const res = await apiFetch('/api/publicar', { method: 'POST' });
    mostrarAlerta(`¡Publicado! JSON actualizado con ${res.total} espacio(s).`);
  } catch (err) {
    mostrarAlerta(err.message, true);
  }
});

document.getElementById('btn-nuevo').addEventListener('click', limpiarFormulario);
document.getElementById('btn-cancelar').addEventListener('click', limpiarFormulario);
document.getElementById('btn-salir').addEventListener('click', async () => {
  await apiFetch('/api/logout', { method: 'POST' }).catch(() => {});
  cerrarSesionLocal();
});

async function entrarAlPanel() {
  vistaLogin.classList.add('oculto');
  vistaPanel.classList.remove('oculto');
  topbarAcciones.classList.remove('oculto');
  await Promise.all([cargarLista(), cargarModelos()]);
}

if (token) {
  entrarAlPanel().catch(() => cerrarSesionLocal());
}