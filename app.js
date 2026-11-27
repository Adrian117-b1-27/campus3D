import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const visorLayout = document.getElementById('visor-layout');
const estadoMensaje = document.getElementById('estado-mensaje');
const mensajeTitulo = document.getElementById('mensaje-titulo');
const mensajeDetalle = document.getElementById('mensaje-detalle');
const listaEspacios = document.getElementById('lista-espacios');
const badgeEstado = document.getElementById('badge-estado');
const avisoModelo = document.getElementById('aviso-modelo');
const canvasContainer = document.getElementById('canvas-container');
const barraVistas = document.getElementById('barra-vistas');
const ayudaControles = document.getElementById('ayuda-controles');
const btnReset = document.getElementById('btn-reset');

let scene, camera, renderer, controls, luzInterior;
let modeloActual = null;
let vistasActuales = [];
let vistaActiva = null;

let vistaOrbitaDefecto = {
  camPos: new THREE.Vector3(12, 8, 12),
  target: new THREE.Vector3(0, 1.5, 0),
  minDist: 3,
  maxDist: 35
};

const transicion = {
  activa: false,
  inicio: 0,
  duracion: 650,
  camDesde: new THREE.Vector3(),
  camHasta: new THREE.Vector3(),
  targetDesde: new THREE.Vector3(),
  targetHasta: new THREE.Vector3(),
  alFinalizar: null
};

function soportaWebGL() {
  try {
    const canvas = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (canvas.getContext('webgl') || canvas.getContext('webgl2')));
  } catch {
    return false;
  }
}

function mostrarError(titulo, detalle, espaciosActivos = []) {
  visorLayout.classList.add('oculto');
  estadoMensaje.classList.remove('oculto');
  mensajeTitulo.textContent = titulo;
  mensajeDetalle.textContent = detalle;
  badgeEstado.textContent = 'Sin selección';

  listaEspacios.innerHTML = '';
  espaciosActivos.forEach((esp) => {
    const enlace = document.createElement('a');
    enlace.href = `#${esp.id}`;
    enlace.className = 'btn-espacio';
    enlace.textContent = esp.nombre;
    listaEspacios.appendChild(enlace);
  });
}

function renderizarFicha(espacio) {
  document.getElementById('info-tipo').textContent = espacio.tipo;
  document.getElementById('info-nombre').textContent = espacio.nombre;
  document.getElementById('info-ubicacion').textContent = espacio.ubicacion;
  document.getElementById('info-telefono').textContent = `Tel: ${espacio.telefono}`;
  document.getElementById('info-correo').textContent = `Correo: ${espacio.correo}`;
  document.getElementById('info-horario').textContent = espacio.horario;
  badgeEstado.textContent = `#${espacio.id}`;

  const ul = document.getElementById('info-servicios');
  ul.innerHTML = '';
  (espacio.servicios || []).forEach((servicio) => {
    const li = document.createElement('li');
    li.textContent = servicio;
    ul.appendChild(li);
  });
}

function inicializarEscena() {
  if (renderer) return;

  scene = new THREE.Scene();

  const width = canvasContainer.clientWidth;
  const height = canvasContainer.clientHeight;
  camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 500);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  canvasContainer.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

  const luzAmbiente = new THREE.HemisphereLight(0xffffff, 0x64748b, 1.3);
  scene.add(luzAmbiente);

  const luzSol = new THREE.DirectionalLight(0xffffff, 1.4);
  luzSol.position.set(12, 20, 10);
  luzSol.castShadow = true;
  scene.add(luzSol);

  // Luz de apoyo cuando el usuario entra al edificio
  luzInterior = new THREE.PointLight(0xfff7ed, 0, 18);
  scene.add(luzInterior);

  const grid = new THREE.GridHelper(28, 28, 0x94a3b8, 0xcbd5e1);
  scene.add(grid);

  window.addEventListener('resize', ajustarTamano);
  animar();
}

function ajustarTamano() {
  if (!renderer || !camera) return;
  const width = canvasContainer.clientWidth;
  const height = canvasContainer.clientHeight;
  if (width === 0 || height === 0) return;

  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

function encuadrarModelo(objeto) {
  const box = new THREE.Box3().setFromObject(objeto);
  const centro = box.getCenter(new THREE.Vector3());
  const tamano = box.getSize(new THREE.Vector3());

  objeto.position.x -= centro.x;
  objeto.position.z -= centro.z;
  objeto.position.y -= box.min.y;

  const maxDim = Math.max(tamano.x, tamano.y, tamano.z, 2);
  const distancia = maxDim * 1.65;

  vistaOrbitaDefecto.target.set(0, tamano.y * 0.4, 0);
  vistaOrbitaDefecto.camPos.set(distancia * 0.75, tamano.y * 0.8 + distancia * 0.35, distancia * 0.85);
  vistaOrbitaDefecto.minDist = maxDim * 0.45;
  vistaOrbitaDefecto.maxDist = maxDim * 4;
}

function configurarControlesModo(tipo) {
  if (tipo === 'interior') {
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.rotateSpeed = -0.45; // Giro tipo vista 360
    controls.minDistance = 0.01;
    controls.maxDistance = 0.2;
    controls.minPolarAngle = Math.PI * 0.15;
    controls.maxPolarAngle = Math.PI * 0.85;
    luzInterior.intensity = 1.6;
    ayudaControles.textContent = 'Modo interior 360° · Arrastra con el dedo o mouse para mirar alrededor';
  } else {
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.rotateSpeed = 0.8;
    controls.minDistance = vistaOrbitaDefecto.minDist;
    controls.maxDistance = vistaOrbitaDefecto.maxDist;
    controls.minPolarAngle = 0.05;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    luzInterior.intensity = 0;
    ayudaControles.textContent = 'Arrastra para girar · Pellizca o usa la rueda para acercar';
  }
}

function activarVista(vista, inmediato = false) {
  if (!camera || !controls || !vista) return;
  vistaActiva = vista;

  // Resaltar botón activo
  document.querySelectorAll('.btn-vista').forEach((btn) => {
    btn.classList.toggle('activa', btn.dataset.vistaId === vista.id);
  });

  let destinoCam = new THREE.Vector3();
  let destinoTarget = new THREE.Vector3();

  if (vista.tipo === 'interior') {
    destinoCam.set(...vista.posicion);
    const mirarA = new THREE.Vector3(...vista.mirarA);
    const dir = mirarA.sub(destinoCam).normalize();
    // Ponemos el pivote justo frente a los ojos para rotar 360° en el sitio
    destinoTarget = destinoCam.clone().add(dir.multiplyScalar(0.05));
  } else {
    destinoCam.copy(vistaOrbitaDefecto.camPos);
    destinoTarget.copy(vistaOrbitaDefecto.target);
  }

  if (inmediato) {
    configurarControlesModo(vista.tipo);
    camera.position.copy(destinoCam);
    controls.target.copy(destinoTarget);
    controls.update();
    return;
  }

  // Relajamos límites durante la animación suave
  controls.minDistance = 0.01;
  controls.maxDistance = 500;
  controls.minPolarAngle = 0;
  controls.maxPolarAngle = Math.PI;

  transicion.camDesde.copy(camera.position);
  transicion.camHasta.copy(destinoCam);
  transicion.targetDesde.copy(controls.target);
  transicion.targetHasta.copy(destinoTarget);
  transicion.inicio = performance.now();
  transicion.activa = true;
  transicion.alFinalizar = () => configurarControlesModo(vista.tipo);
}

function renderizarBarraVistas(vistas) {
  vistasActuales = (vistas && vistas.length > 0)
    ? vistas
    : [{ id: 'exterior', nombre: 'Vista exterior', tipo: 'orbita' }];

  barraVistas.innerHTML = '';
  vistasActuales.forEach((vista) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-vista';
    btn.dataset.vistaId = vista.id;
    btn.textContent = vista.nombre;
    btn.addEventListener('click', () => activarVista(vista, false));
    barraVistas.appendChild(btn);
  });
}

function crearMaquetaTemporal() {
  const grupo = new THREE.Group();
  const matPared = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.75 });
  const matPiso = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.85 });
  const matTecho = new THREE.MeshStandardMaterial({ color: 0x8b1e24, roughness: 0.6 });
  const matMueble = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6 });

  // Piso (8m x 10m)
  const piso = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 10), matPiso);
  piso.position.y = 0.1;

  // Muros laterales y trasero con grosor
  const paredFondo = new THREE.Mesh(new THREE.BoxGeometry(8, 3.2, 0.25), matPared);
  paredFondo.position.set(0, 1.8, -4.875);

  const paredIzq = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 10), matPared);
  paredIzq.position.set(-3.875, 1.8, 0);

  const paredDer = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 10), matPared);
  paredDer.position.set(3.875, 1.8, 0);

  // Fachada frontal dividida para dejar puerta abierta
  const frenteIzq = new THREE.Mesh(new THREE.BoxGeometry(2.9, 3.2, 0.25), matPared);
  frenteIzq.position.set(-2.55, 1.8, 4.875);

  const frenteDer = new THREE.Mesh(new THREE.BoxGeometry(2.9, 3.2, 0.25), matPared);
  frenteDer.position.set(2.55, 1.8, 4.875);

  const dintel = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 0.25), matPared);
  dintel.position.set(0, 2.95, 4.875);

  // Techo
  const techo = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.25, 10.4), matTecho);
  techo.position.y = 3.525;

  // Referencias interiores (mostrador y tablero) para ubicar el espacio en 360°
  const mostrador = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.0, 0.8), matMueble);
  mostrador.position.set(-2.1, 0.7, 0.5);

  const tablero = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.9, 0.1), matTecho);
  tablero.position.set(0, 2.0, -4.7);

  grupo.add(piso, paredFondo, paredIzq, paredDer, frenteIzq, frenteDer, dintel, techo, mostrador, tablero);
  return grupo;
}

function cargarModelo(nombreArchivo) {
  if (modeloActual) {
    scene.remove(modeloActual);
    modeloActual = null;
  }

  avisoModelo.classList.add('oculto');
  const loader = new GLTFLoader();
  const ruta = `./models/${nombreArchivo}`;

  loader.load(
    ruta,
    (gltf) => {
      modeloActual = gltf.scene;
      scene.add(modeloActual);
      encuadrarModelo(modeloActual);
      activarVista(vistasActuales[0], true);
    },
    undefined,
    () => {
      modeloActual = crearMaquetaTemporal();
      scene.add(modeloActual);
      encuadrarModelo(modeloActual);
      activarVista(vistasActuales[0], true);
      avisoModelo.textContent = `Maqueta temporal (esperando models/${nombreArchivo})`;
      avisoModelo.classList.remove('oculto');
    }
  );
}

function animar() {
  requestAnimationFrame(animar);

  if (transicion.activa && camera && controls) {
    const t = Math.min((performance.now() - transicion.inicio) / transicion.duracion, 1);
    const suavizado = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

    camera.position.lerpVectors(transicion.camDesde, transicion.camHasta, suavizado);
    controls.target.lerpVectors(transicion.targetDesde, transicion.targetHasta, suavizado);

    if (t >= 1) {
      transicion.activa = false;
      if (transicion.alFinalizar) transicion.alFinalizar();
    }
  }

  if (luzInterior && camera && luzInterior.intensity > 0) {
    luzInterior.position.copy(camera.position);
  }

  if (controls && !transicion.activa) controls.update();
  if (renderer && scene && camera) renderer.render(scene, camera);
}

async function iniciarVisor() {
  if (!soportaWebGL()) {
    mostrarError(
      'Navegador sin soporte 3D (WebGL)',
      'Tu dispositivo no soporta WebGL. Prueba abriendo este enlace en Chrome, Edge, Firefox o Safari actualizados.'
    );
    return;
  }

  let datos;
  try {
    const respuesta = await fetch('./data/espacios.json', { cache: 'no-store' });
    if (!respuesta.ok) throw new Error('No se pudo leer espacios.json');
    datos = await respuesta.json();
  } catch {
    mostrarError('Error cargando datos', 'No fue posible cargar la información de los espacios.');
    return;
  }

  const espacios = datos.espacios || [];
  const activos = espacios.filter((e) => e.activo);
  const idActual = window.location.hash.replace('#', '').trim().toLowerCase();

  if (!idActual) {
    mostrarError(
      'Selecciona un espacio del campus',
      'Escanea el código QR de un edificio o elige uno de los espacios habilitados:',
      activos
    );
    return;
  }

  const espacio = espacios.find((e) => e.id.toLowerCase() === idActual);

  if (!espacio) {
    mostrarError(
      'Espacio no encontrado',
      `No existe ningún recurso registrado con el identificador "#${idActual}".`,
      activos
    );
    return;
  }

  if (!espacio.activo) {
    mostrarError(
      'Espacio desactivado temporalmente',
      `La ficha de "${espacio.nombre}" no se encuentra habilitada en este momento.`,
      activos
    );
    return;
  }

  estadoMensaje.classList.add('oculto');
  visorLayout.classList.remove('oculto');

  renderizarFicha(espacio);
  renderizarBarraVistas(espacio.vistas);
  inicializarEscena();
  ajustarTamano();
  cargarModelo(espacio.modelo);
}

btnReset.addEventListener('click', () => {
  if (vistaActiva) activarVista(vistaActiva, false);
});

// Atajo útil para desarrollador: presionar "P" imprime coordenadas actuales para copiar al JSON
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'p' && camera && controls) {
    const pos = camera.position.toArray().map((n) => Number(n.toFixed(2)));
    const target = controls.target.toArray().map((n) => Number(n.toFixed(2)));
    console.log(JSON.stringify({ posicion: pos, mirarA: target }, null, 2));
  }
});

window.addEventListener('hashchange', iniciarVisor);
iniciarVisor();