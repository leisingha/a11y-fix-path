// Explainer: one button, followed from the code you write to what a screen reader says.
//
// How the page is organised (read this first):
//   1. STEPS      - the tour, as a plain list. The step number is the main state.
//   2. Machines   - three small state machines (see shared/machine.js):
//                     view   : loading -> ready | unavailable   (could WebGL start?)
//                     motion : animated <-> reduced             (camera and ring animation)
//                     travel : resting <-> traveling            (is the 3D button moving?)
//   3. The scene  - four stops along a track. A 3D button rides the track.
//                     Stop 1 code card, Stop 2 DOM tree of boxes,
//                     Stop 3 accessibility tree of spheres, Stop 4 a speaker with sound rings.
//   4. go(i)      - moves to step i: updates the words, then tells the scene what to show.
//
// Every word lives in the DOM panel. The canvas is a picture of the same steps
// and is hidden from screen readers.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { makePanelTexture, roundRect, MONO } from './panel.js';

var RED = '#b91c1c', GREEN = '#15803d', MUTED = '#71717a', INK = '#18181b';

// ---------------------------------------------------------------------------
// 1. The tour
// ---------------------------------------------------------------------------
var STATIONS = [
  { key: 'jsx', label: '1 · The JSX you write' },
  { key: 'dom', label: '2 · The DOM the browser builds' },
  { key: 'tree', label: '3 · The accessibility tree' },
  { key: 'sr', label: '4 · What a screen reader says' }
];

var CONTENT = {
  before: {
    jsx: [
      { text: '<button', mono: true },
      { text: 'onClick={subscribe}>', mono: true, indent: 1 },
      { text: '<SendIcon />', mono: true, indent: 1 },
      { text: '</button>', mono: true },
      { text: 'No text. No label.', color: RED, bold: true }
    ],
    dom: [
      { text: '<button>', mono: true },
      { text: '<svg>…paths…</svg>', mono: true, indent: 1 },
      { text: '</button>', mono: true },
      { text: 'Looks fine on screen:', color: MUTED },
      { text: 'a paper-plane icon.', color: MUTED }
    ],
    tree: [
      { text: 'role:  button', mono: true },
      { text: 'name:  ""', mono: true, color: RED, bold: true },
      { text: 'focusable: yes', mono: true },
      { text: 'The name is empty.', color: RED, bold: true }
    ],
    sr: [
      { text: '"button"', size: 40, bold: true, color: RED },
      { text: '' },
      { text: 'Which button? What does', color: MUTED },
      { text: 'it do? The user has to guess.', color: MUTED }
    ]
  },
  after: {
    jsx: [
      { text: '<button', mono: true },
      { text: 'aria-label="Subscribe"', mono: true, indent: 1, color: GREEN, bold: true },
      { text: 'onClick={subscribe}>', mono: true, indent: 1 },
      { text: '<SendIcon />', mono: true, indent: 1 },
      { text: '</button>', mono: true }
    ],
    dom: [
      { text: '<button', mono: true },
      { text: 'aria-label="Subscribe">', mono: true, indent: 1, color: GREEN, bold: true },
      { text: '<svg>…paths…</svg>', mono: true, indent: 1 },
      { text: '</button>', mono: true },
      { text: 'Same icon on screen.', color: MUTED }
    ],
    tree: [
      { text: 'role:  button', mono: true },
      { text: 'name:  "Subscribe"', mono: true, color: GREEN, bold: true },
      { text: 'focusable: yes', mono: true },
      { text: 'Name comes from aria-label.', color: GREEN, bold: true }
    ],
    sr: [
      { text: '"Subscribe, button"', size: 40, bold: true, color: GREEN },
      { text: '' },
      { text: 'The user knows what it is', color: MUTED },
      { text: 'and what pressing it does.', color: MUTED }
    ]
  }
};

// at: which stop the camera looks at (-1 means all four).
// phase: a short name for this part of the tour, written onto <body> as data-phase.
var STEPS = [
  { phase: 'intro', mode: 'before', at: -1, title: 'One button, four stops',
    body: 'This is the subscribe button from the fixer. It shows a paper-plane icon and nothing else. Follow it through four stops on the way to a screen reader user, first broken, then fixed.' },
  { phase: 'before', mode: 'before', at: 0, title: 'Stop 1: the JSX',
    body: 'The developer wrote a button that holds only an icon component. Sighted users see the icon, so nothing looks wrong in review.' },
  { phase: 'before', mode: 'before', at: 1, title: 'Stop 2: the DOM',
    body: 'React turns the JSX into real elements: a card with an image, a heading, an input, a button and a link. The button holds an SVG and no text, so the browser has nothing to call it.' },
  { phase: 'before', mode: 'before', at: 2, title: 'Stop 3: the accessibility tree',
    body: 'The browser builds a second tree for assistive technology. Each node gets a role and a name. The button node has the role button and an empty name, shown here as a hollow red node.' },
  { phase: 'before', mode: 'before', at: 3, title: 'Stop 4: the screen reader',
    body: 'The screen reader reads the role and the name aloud. With no name, the user hears only "button". This fails WCAG 4.1.2, Name, Role, Value.' },
  { phase: 'fixing', mode: 'after', at: -1, title: 'Apply the fix',
    body: 'The fixer proposed one attribute: aria-label="Subscribe". It is a Tier 2 fix because a person has to confirm the word is right. The button goes back to the start to make the trip again.' },
  { phase: 'after', mode: 'after', at: 0, title: 'Stop 1: the JSX, fixed',
    body: 'One attribute was added. The icon and the click handler are unchanged, so the button looks exactly the same.' },
  { phase: 'after', mode: 'after', at: 1, title: 'Stop 2: the DOM, fixed',
    body: 'The aria-label attribute is carried into the DOM unchanged. The tree of elements is the same shape as before.' },
  { phase: 'after', mode: 'after', at: 2, title: 'Stop 3: the tree, fixed',
    body: 'The browser now has a name to use. The button node is filled in: role button, name "Subscribe".' },
  { phase: 'done', mode: 'after', at: 3, title: 'Stop 4: the screen reader, fixed',
    body: 'The user hears "Subscribe, button". Same pixels, different experience. The fixer re-ran its check and the warning is gone.' }
];

var current = 0; // the step number: the main piece of state on this page

// ---------------------------------------------------------------------------
// 2. State machines
// ---------------------------------------------------------------------------
var view = createMachine('view', 'loading', {
  loading: { READY: 'ready', FAIL: 'unavailable' }
});

var systemReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
var motion = createMachine('motion', systemReduce && systemReduce.matches ? 'reduced' : 'animated', {
  animated: { REDUCE: 'reduced' },
  reduced: { ANIMATE: 'animated' }
});

var travel = createMachine('travel', 'resting', {
  resting: { GO: 'traveling' },
  traveling: { GO: 'traveling', ARRIVE: 'resting' }
});

// ---------------------------------------------------------------------------
// DOM wiring
// ---------------------------------------------------------------------------
var stepTitle = document.getElementById('stepTitle');
var stepBody = document.getElementById('stepBody');
var stepCount = document.getElementById('stepCount');
var prevBtn = document.getElementById('prev');
var nextBtn = document.getElementById('next');
var modeBefore = document.getElementById('modeBefore');
var modeAfter = document.getElementById('modeAfter');
var motionBox = document.getElementById('motion');
var stage = document.getElementById('stage');

motionBox.checked = motion.state === 'animated';
motionBox.onchange = function () { motion.send(motionBox.checked ? 'ANIMATE' : 'REDUCE'); };
if (systemReduce && systemReduce.addEventListener) {
  // Follow the system setting if it changes while the page is open.
  systemReduce.addEventListener('change', function () {
    motion.send(systemReduce.matches ? 'REDUCE' : 'ANIMATE');
    motionBox.checked = motion.state === 'animated';
  });
}

// ---------------------------------------------------------------------------
// 3. The scene
// ---------------------------------------------------------------------------
var SPACING = 7;
var TRACK_Z = 1.9;
var STOP_OFFSET = 2.5; // the tile parks to the right of each stop's prop, so it doesn't block it
function stationX(i) { return (i - 1.5) * SPACING; }
function stopX(i) { return stationX(i) + STOP_OFFSET; }

var renderer, scene, camera;
var camGoalPos = new THREE.Vector3(), camGoalLook = new THREE.Vector3(), camLook = new THREE.Vector3();
var cards = [], gates = [], cardTextures = { before: [], after: [] };
var tile, tileHalo;
var tileFrom = 0, tileTo = 0, tileT = 1;
var domButtonBox, treeButtonNode, treeButtonWire, treeLabelBefore, treeLabelAfter;
var rings = [], srLabelBefore, srLabelAfter;
var currentMode = null;
var lastTime = performance.now(), elapsed = 0; // seconds, for animation

function canvasTexture(w, h, draw) {
  var c = document.createElement('canvas');
  c.width = w * 2; c.height = h * 2;
  var g = c.getContext('2d');
  g.scale(2, 2);
  draw(g, w, h);
  var t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// A text label that always faces the camera: a small white pill with a thin border, like a badge on the page.
function makeLabel(text, color, height) {
  var font = '600 30px ' + MONO;
  var g0 = document.createElement('canvas').getContext('2d');
  g0.font = font;
  var w = Math.ceil(g0.measureText(text).width) + 40;
  var tex = canvasTexture(w, 52, function (g, cw, ch) {
    g.fillStyle = '#ffffff';
    roundRect(g, 1.5, 1.5, cw - 3, ch - 3, 12); g.fill();
    g.lineWidth = 2;
    g.strokeStyle = '#e4e4e7';
    roundRect(g, 1.5, 1.5, cw - 3, ch - 3, 12); g.stroke();
    g.fillStyle = color;
    g.font = font;
    g.textBaseline = 'middle';
    g.fillText(text, 20, ch / 2 + 1);
  });
  var sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, toneMapped: false }));
  var hgt = height || 0.32;
  sprite.scale.set(hgt * w / 52, hgt, 1);
  return sprite;
}

// A standard material: soft and slightly glossy, lit by the room light.
function std(color, extra) {
  var opts = { color: color, roughness: 0.45, metalness: 0 };
  for (var k in extra) opts[k] = extra[k];
  return new THREE.MeshStandardMaterial(opts);
}

// A box with rounded edges. r is the corner radius.
function roundedBox(w, h, d, r, material) {
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, r), material);
}

function shadowed(mesh) { mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }

function initScene() {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (e) {
    view.send('FAIL');
    stage.innerHTML = '<p style="padding:20px">The 3D view is not available on this machine. The steps on the right carry the full explanation.</p>';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0xfafafa);
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps whites white and colours true
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');

  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xfafafa, 32, 70);
  camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);

  // Soft light from a built-in studio room, plus one light from above that casts soft shadows.
  var pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.add(new THREE.HemisphereLight(0xffffff, 0xe4e4e7, 0.5));
  var sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-4, 16, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -16; sun.shadow.camera.right = 16;
  sun.shadow.camera.top = 10; sun.shadow.camera.bottom = -10;
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  // The floor only shows shadows, so it melts into the page background with no edge.
  var floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 60), new THREE.ShadowMaterial({ opacity: 0.1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // The track: one long, low rounded strip.
  var track = shadowed(roundedBox(SPACING * 3 + 4, 0.06, 0.95, 0.03, std(0xf4f4f5)));
  track.position.set(STOP_OFFSET / 2, 0.03, TRACK_Z);
  scene.add(track);

  for (var i = 0; i < STATIONS.length; i++) {
    var x = stationX(i);

    // Info card floating above each stop. A thin white slab, with the words on a plane just in front of it.
    cardTextures.before.push(makeCardTexture('before', i));
    cardTextures.after.push(makeCardTexture('after', i));
    var card = roundedBox(3.9, 2.92, 0.08, 0.04, std(0xffffff)); // no shadow: a floating card's shadow reads as a grey band on the floor
    card.position.set(x, 4.2, -0.6);
    card.rotation.x = -0.04;
    scene.add(card);
    var face = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, toneMapped: false }); // unlit, so the text stays crisp
    var facePlane = new THREE.Mesh(new THREE.PlaneGeometry(3.86, 2.88), face);
    facePlane.position.z = 0.045;
    card.add(facePlane);
    cards.push({ mesh: card, face: face });

    // A round pad on the track where the button stops. The pad under the button lights up red or green.
    var pad = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.03, 64), std(0xe4e4e7));
    pad.position.set(x + STOP_OFFSET, 0.075, TRACK_Z);
    pad.receiveShadow = true;
    scene.add(pad);
    gates.push(pad);
  }

  buildCodeProp(stationX(0));
  buildDomProp(stationX(1));
  buildTreeProp(stationX(2));
  buildSpeakerProp(stationX(3));

  // The button that rides the track: a glossy blue tile with a send icon on its face.
  var blue = new THREE.MeshPhysicalMaterial({ color: 0x2563eb, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  tile = shadowed(roundedBox(0.85, 0.85, 0.24, 0.1, blue));
  tile.position.set(stopX(0), 0.75, TRACK_Z);
  scene.add(tile);
  var icon = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: sendIconTexture(), transparent: true, toneMapped: false }));
  icon.position.z = 0.125;
  tile.add(icon);

  // A soft ring on the track under the button: red while it is broken, green once it is fixed.
  tileHalo = new THREE.Mesh(new THREE.RingGeometry(0.64, 0.68, 96), new THREE.MeshBasicMaterial({ color: 0xdc2626, transparent: true, opacity: 0.7, toneMapped: false }));
  tileHalo.rotation.x = -Math.PI / 2;
  scene.add(tileHalo);

  window.addEventListener('resize', resize);
  resize();
  view.send('READY');
  requestAnimationFrame(loop);
}

// The "send" icon from the Lucide icon set (ISC licence), drawn as white lines.
function sendIconTexture() {
  return canvasTexture(128, 128, function (g, w) {
    g.scale(w / 24, w / 24);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.stroke(new Path2D('M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z'));
    g.stroke(new Path2D('m21.854 2.147-10.94 10.939'));
  });
}

function makeCardTexture(mode, i) {
  var st = STATIONS[i];
  var status = null;
  if (i >= 2) status = mode === 'before' ? 'broken' : 'fixed';
  return makePanelTexture(st.label, CONTENT[mode][st.key], { status: status });
}

// Stop 1: a small code editor window standing on the floor.
function buildCodeProp(x) {
  var tex = canvasTexture(256, 180, function (g, w, h) {
    g.fillStyle = '#18181b'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#27272a'; g.fillRect(0, 0, w, 28);
    ['#ff5f57', '#febc2e', '#28c840'].forEach(function (c, k) { g.fillStyle = c; g.beginPath(); g.arc(16 + k * 15, 14, 4.5, 0, 7); g.fill(); });
    g.fillStyle = '#a1a1aa'; g.font = '500 12px ' + MONO; g.fillText('NewsletterCard.jsx', 70, 18);
    var lines = [['#93c5fd', '<button'], ['#fdba74', '  onClick={subscribe}>'], ['#5eead4', '  <SendIcon />'], ['#93c5fd', '</button>']];
    g.font = '400 16px ' + MONO;
    lines.forEach(function (ln, k) { g.fillStyle = ln[0]; g.fillText(ln[1], 16, 62 + k * 27); });
  });
  var slab = shadowed(roundedBox(2.4, 1.7, 0.1, 0.05, std(0x18181b, { roughness: 0.35 })));
  slab.position.set(x, 1.0, 0.2);
  slab.rotation.x = -0.12;
  scene.add(slab);
  var screen = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.6), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  screen.position.z = 0.055;
  slab.add(screen);
}

// Stop 2: the DOM as a small tree of boxes. The button box is blue and holds an svg box.
function buildDomProp(x) {
  var names = ['img', 'h2', 'input', 'button', 'a'];
  var root = shadowed(roundedBox(1.3, 0.42, 0.42, 0.08, std(0xe4e4e7)));
  root.position.set(x, 2.05, 0.2);
  scene.add(root);
  var rl = makeLabel('div.card', INK, 0.26); rl.position.set(x, 2.55, 0.45); scene.add(rl);
  var linePts = [];
  for (var k = 0; k < names.length; k++) {
    var cx = x + (k - 2) * 0.85;
    var isBtn = names[k] === 'button';
    var mat = isBtn ? new THREE.MeshPhysicalMaterial({ color: 0x2563eb, roughness: 0.3, clearcoat: 0.6 }) : std(0xe4e4e7);
    var box = shadowed(roundedBox(0.5, 0.5, 0.5, 0.08, mat));
    box.position.set(cx, 1.0, 0.2);
    scene.add(box);
    var lab = makeLabel(names[k], isBtn ? '#1d4ed8' : INK, 0.22); lab.position.set(cx, 0.55, 0.55); scene.add(lab);
    linePts.push(x, 1.84, 0.2, cx, 1.25, 0.2);
    if (isBtn) {
      domButtonBox = box;
      var svg = shadowed(roundedBox(0.28, 0.28, 0.28, 0.05, std(0xfde68a)));
      svg.position.set(cx + 0.7, 0.35, 0.6);
      scene.add(svg);
      var sl = makeLabel('svg', INK, 0.2); sl.position.set(cx + 0.7, 0.72, 0.75); scene.add(sl);
      linePts.push(cx, 0.75, 0.2, cx + 0.7, 0.49, 0.6);
    }
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
  scene.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xa1a1aa })));
}

// Stop 3: the accessibility tree as spheres. The button node changes with the fix:
// before, it is an empty red glass bubble (no name); after, a solid green sphere.
function buildTreeProp(x) {
  var roles = ['image', 'heading', 'textbox', 'button', 'link'];
  var root = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.3, 48, 24), std(0xd4d4d8, { roughness: 0.25 })));
  root.position.set(x, 2.1, 0.2);
  scene.add(root);
  var rl = makeLabel('group', INK, 0.26); rl.position.set(x, 2.6, 0.45); scene.add(rl);
  var pts = [];
  for (var k = 0; k < roles.length; k++) {
    var cx = x + (k - 2) * 0.85;
    var isBtn = roles[k] === 'button';
    pts.push(x, 1.85, 0.2, cx, 1.22, 0.2);
    if (isBtn) {
      treeButtonNode = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.3, 48, 24), new THREE.MeshPhysicalMaterial({ color: 0x16a34a, roughness: 0.25, clearcoat: 0.5 })));
      treeButtonNode.position.set(cx, 1.0, 0.2);
      scene.add(treeButtonNode);
      // The empty node: a see-through red bubble with a thin red outline.
      treeButtonWire = new THREE.Group();
      treeButtonWire.add(new THREE.Mesh(new THREE.SphereGeometry(0.3, 48, 24), new THREE.MeshPhysicalMaterial({ color: 0xef4444, roughness: 0.15, transparent: true, opacity: 0.22, depthWrite: false })));
      treeButtonWire.add(new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.012, 8, 96), new THREE.MeshBasicMaterial({ color: 0xdc2626, toneMapped: false })));
      treeButtonWire.position.copy(treeButtonNode.position);
      scene.add(treeButtonWire);
      treeLabelBefore = makeLabel('button  name: ""', RED, 0.24);
      treeLabelAfter = makeLabel('button "Subscribe"', GREEN, 0.24);
      treeLabelBefore.position.set(cx + 0.25, 0.45, 0.7);
      treeLabelAfter.position.set(cx + 0.25, 0.45, 0.7);
      scene.add(treeLabelBefore); scene.add(treeLabelAfter);
    } else {
      var node = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.22, 40, 20), std(0xd4d4d8, { roughness: 0.25 })));
      node.position.set(cx, 1.0, 0.2);
      scene.add(node);
      var lab = makeLabel(roles[k], MUTED, 0.2); lab.position.set(cx, 0.6, 0.5); scene.add(lab);
    }
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  scene.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xa1a1aa })));
}

// Stop 4: a speaker. Sound rings come out of it: one weak red ring before, three green after.
function buildSpeakerProp(x) {
  var body = shadowed(roundedBox(1.1, 1.5, 0.8, 0.12, std(0x27272a, { roughness: 0.6 })));
  body.position.set(x - 0.9, 0.75, 0.0);
  scene.add(body);
  var cone = shadowed(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.2, 0.12, 64), std(0x52525b, { roughness: 0.7 })));
  cone.rotation.x = Math.PI / 2;
  cone.position.set(x - 0.9, 0.9, 0.44);
  scene.add(cone);
  var trim = new THREE.Mesh(new THREE.TorusGeometry(0.41, 0.025, 12, 96), std(0x71717a, { roughness: 0.3, metalness: 0.4 }));
  trim.position.set(x - 0.9, 0.9, 0.5);
  scene.add(trim);
  for (var k = 0; k < 3; k++) {
    var ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.018, 12, 128), new THREE.MeshBasicMaterial({ color: 0x16a34a, transparent: true, opacity: 0.8, toneMapped: false }));
    ring.position.set(x - 0.9, 0.9, 0.6);
    scene.add(ring);
    rings.push(ring);
  }
  srLabelBefore = makeLabel('"button"', RED, 0.34);
  srLabelAfter = makeLabel('"Subscribe, button"', GREEN, 0.34);
  srLabelBefore.position.set(x + 0.9, 1.9, 0.6);
  srLabelAfter.position.set(x + 0.9, 1.9, 0.6);
  scene.add(srLabelBefore); scene.add(srLabelAfter);
}

// Switch every part of the scene that depends on before/after.
function setMode(mode) {
  currentMode = mode;
  for (var i = 0; i < cards.length; i++) {
    cards[i].face.map = cardTextures[mode][i];
    cards[i].face.needsUpdate = true;
  }
  var broken = mode === 'before';
  tileHalo.material.color.set(broken ? 0xdc2626 : 0x16a34a);
  treeButtonNode.visible = !broken;
  treeButtonWire.visible = broken;
  treeLabelBefore.visible = broken; treeLabelAfter.visible = !broken;
  srLabelBefore.visible = broken; srLabelAfter.visible = !broken;
  for (var k = 0; k < rings.length; k++) {
    rings[k].material.color.set(broken ? 0xdc2626 : 0x16a34a);
    rings[k].visible = broken ? k === 0 : true;
  }
}

function resize() {
  if (!renderer) return;
  var w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  aimCamera(STEPS[current].at, true);
}

function aimCamera(at, jump) {
  var aspect = camera.aspect || 1.6;
  if (at < 0) {
    var dist = Math.max(27, 40 / aspect);
    camGoalPos.set(STOP_OFFSET / 2, dist * 0.28, dist);
    camGoalLook.set(STOP_OFFSET / 2, 2.3, 0);
  } else {
    var d = Math.max(10, 14.5 / aspect);
    camGoalPos.set(stationX(at) + 1.6, 4.4, d);
    camGoalLook.set(stationX(at) + 0.9, 2.5, 0);
  }
  if (jump || motion.state === 'reduced') {
    camera.position.copy(camGoalPos);
    camLook.copy(camGoalLook);
  }
}

// Send the tile to a stop. The travel machine records that it is moving.
function sendTile(from, to) {
  tileFrom = from; tileTo = to; tileT = 0;
  travel.send('GO');
}

function loop() {
  requestAnimationFrame(loop);
  var now = performance.now();
  var dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  elapsed += dt;
  var time = elapsed;
  var animated = motion.state === 'animated';

  // Camera eases toward its goal (or jumps there with reduced motion).
  var k = animated ? 1 - Math.pow(0.02, dt) : 1;
  camera.position.lerp(camGoalPos, k);
  camLook.lerp(camGoalLook, k);
  camera.lookAt(camLook);

  // Tile travel.
  if (travel.state === 'traveling') {
    tileT = animated ? Math.min(1, tileT + dt * 0.8) : 1;
    if (tileT >= 1) travel.send('ARRIVE');
  }
  // Ease in and out (cubic): starts gently, glides, and settles.
  var e = tileT < 0.5 ? 4 * tileT * tileT * tileT : 1 - Math.pow(-2 * tileT + 2, 3) / 2;
  var lift = Math.sin(e * Math.PI); // 0 at the stops, 1 halfway
  var dir = stopX(tileTo) >= stopX(tileFrom) ? 1 : -1;
  tile.position.x = stopX(tileFrom) + (stopX(tileTo) - stopX(tileFrom)) * e;
  tile.position.y = 0.75 + (animated ? Math.sin(time * 1.6) * 0.025 + lift * 0.18 : 0);
  tile.rotation.z = animated && travel.state === 'traveling' ? -dir * lift * 0.12 : 0; // leans into the move
  tileHalo.position.set(tile.position.x, 0.093, TRACK_Z);
  tileHalo.material.opacity = 0.7 * (1 - lift);

  // Pads: the one under the resting button takes a light red or green tint.
  for (var g = 0; g < gates.length; g++) {
    var active = g === tileTo && travel.state === 'resting' && STEPS[current].at >= 0;
    gates[g].material.color.set(active ? (currentMode === 'before' ? 0xfee2e2 : 0xdcfce7) : 0xe4e4e7);
  }

  // Sound rings: expand and fade on a loop, or sit still with reduced motion.
  for (var r = 0; r < rings.length; r++) {
    var p = animated ? ((time * 0.45 + r / 3) % 1) : (r + 1) / 4;
    var out = 1 - (1 - p) * (1 - p); // fast at first, then slowing, like sound spreading
    var reach = currentMode === 'before' ? 1.2 : 3.2;
    var s = 0.6 + out * reach;
    rings[r].scale.set(s, s, s);
    rings[r].material.opacity = Math.pow(1 - p, 1.5) * 0.8;
  }

  // The tree's button node pulses gently so the eye finds it.
  var pulse = animated ? 1 + Math.sin(time * 2) * 0.04 : 1;
  treeButtonNode.scale.setScalar(pulse);
  treeButtonWire.scale.setScalar(pulse);
  domButtonBox.position.y = 1.0 + (animated ? Math.sin(time * 1.5) * 0.04 : 0); // floats a little so the eye finds it

  renderer.render(scene, camera);
}

// ---------------------------------------------------------------------------
// 4. Moving between steps
// ---------------------------------------------------------------------------

function go(i) {
  var prev = current;
  current = Math.max(0, Math.min(STEPS.length - 1, i));
  var s = STEPS[current];
  document.body.setAttribute('data-step', String(current));
  document.body.setAttribute('data-phase', s.phase);

  stepTitle.textContent = s.title;
  stepBody.textContent = s.body;
  stepCount.textContent = 'Step ' + (current + 1) + ' of ' + STEPS.length + ' · ' + (s.mode === 'before' ? 'Before the fix' : 'After the fix');
  prevBtn.disabled = current === 0;
  nextBtn.textContent = current === STEPS.length - 1 ? 'Start over' : 'Next step →';
  modeBefore.setAttribute('aria-pressed', String(s.mode === 'before'));
  modeAfter.setAttribute('aria-pressed', String(s.mode === 'after'));
  document.getElementById('nextPiece').hidden = current !== STEPS.length - 1;

  if (view.state !== 'ready') return;
  if (s.mode !== currentMode) {
    setMode(s.mode);
    sendTile(tileTo, Math.max(0, s.at)); // a new trip starts from wherever the tile is
  } else if (s.at >= 0) {
    sendTile(tileTo, s.at);
  }
  aimCamera(s.at, false);
}

prevBtn.onclick = function () { go(current - 1); };
nextBtn.onclick = function () { go(current === STEPS.length - 1 ? 0 : current + 1); };
modeBefore.onclick = function () { go(0); };
modeAfter.onclick = function () { go(5); };
document.addEventListener('keydown', function (e) {
  var tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.key === 'ArrowRight') go(current + 1);
  if (e.key === 'ArrowLeft') go(current - 1);
});

// Show the words first, then build the 3D scene on the next tick, so the text never waits for WebGL.
go(0);
setTimeout(function () {
  initScene();
  if (view.state === 'ready') {
    setMode(STEPS[current].mode);
    aimCamera(STEPS[current].at, true);
    go(current);
  }
}, 0);
