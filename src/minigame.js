// Minigame: a card that looks fine but sounds broken. Inspect each part, hear what a screen reader says, pick the fix.
// No timer. Each round breaks a different 3 of the 5 parts, so it can be played again.
import * as THREE from 'three';
import { LEVELS } from './levels.js';
import { roundRect, SANS, MONO } from './panel.js';
import { speak, chime, thud, toggleVoice, onVoiceChange } from './sound.js';

// Nothing is counted or scored. The only progress shown is which card you are on and how many problems are left.
var cardNo = 0; // which card (level) is on the table: 0, 1 or 2
function parts() { return LEVELS[cardNo].parts; }

// The progress through the three cards:
//
//   playing --CLEAR--> cleared --NEXT--> playing     (cards 1 and 2: a Next card button appears)
//   playing --FINISH--> finished --RESTART--> playing  (card 3: the end of the game)
var level = createMachine('level', 'playing', {
  'playing':  { CLEAR: 'cleared', FINISH: 'finished' },
  'cleared':  { NEXT: 'playing' },
  'finished': { RESTART: 'playing' }
});

// ---------- state ----------
// The round as a state machine:
//
//   intro ----------HEAR_FINE / HEAR_BROKEN----------> hearing-fine / hearing-broken
//   hearing-broken --WRONG--> hearing-broken   (a wrong fix: try another)
//   hearing-broken --FIX----> hearing-fine     (that part is fixed now)
//   hearing-broken --WIN----> won              (that was the last broken part)
//   won ------------NEW_ROUND-> intro
//
// In "won" nothing can be selected, so the Play again panel can't be replaced by accident.
var game = createMachine('game', 'intro', {
  'intro':          { HEAR_FINE: 'hearing-fine', HEAR_BROKEN: 'hearing-broken' },
  'hearing-fine':   { HEAR_FINE: 'hearing-fine', HEAR_BROKEN: 'hearing-broken' },
  'hearing-broken': { HEAR_FINE: 'hearing-fine', HEAR_BROKEN: 'hearing-broken', WRONG: 'hearing-broken', FIX: 'hearing-fine', WIN: 'won' },
  'won':            { NEW_ROUND: 'intro' }
});

// Each part also has its own small lifecycle for the round:
//   fine:   unheard -> heard
//   broken: unheard -> heard -> fixed
var round = { broken: {}, fixed: {}, heard: {}, wrongTried: {}, number: 1, selected: null, hinted: {} };

var listBox = document.getElementById('parts');
var inspect = document.getElementById('inspect');
var status = document.getElementById('status');
var scoreBox = document.getElementById('score');
var stage = document.getElementById('stage');
var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function pickBroken() {
  var ids = parts().map(function (p) { return p.id; });
  // Shuffle with plain swaps, then keep the first three.
  for (var i = ids.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = ids[i]; ids[i] = ids[j]; ids[j] = t;
  }
  var out = {};
  for (var k = 0; k < 3; k++) out[ids[k]] = true;
  // On the very first round the card must include its mustBreak part (the button on card 1),
  // so the first play matches the explainer.
  var must = LEVELS[cardNo].mustBreak;
  if (round.number === 1 && must && !out[must]) { delete out[ids[2]]; out[must] = true; }
  return out;
}

function brokenLeft() {
  var n = 0;
  for (var id in round.broken) if (!round.fixed[id]) n++;
  return n;
}

function partById(id) {
  var list = parts();
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

// ---------- DOM ----------
function renderList() {
  refreshTree();
  renderMap();
  listBox.innerHTML = '';
  parts().forEach(function (p, i) {
    var li = document.createElement('li');
    var b = document.createElement('button');
    var mark = round.fixed[p.id] ? ' ✓ fixed' : (round.heard[p.id] && !round.broken[p.id] ? ' ✓ fine' : '');
    b.textContent = p.label + mark;
    b.setAttribute('aria-pressed', String(round.selected === p.id));
    b.setAttribute('data-part', p.id);
    b.onclick = function () { select(p.id); };
    b.onkeydown = function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var n = (i + (e.key === 'ArrowDown' ? 1 : parts().length - 1)) % parts().length;
        listBox.querySelectorAll('button')[n].focus();
      }
    };
    li.appendChild(b);
    listBox.appendChild(li);
  });
  scoreBox.textContent = 'Card ' + (cardNo + 1) + ' of ' + LEVELS.length + ': ' + LEVELS[cardNo].title + ' · ' + brokenLeft() + ' of 3 problems left';
  document.body.setAttribute('data-card', String(cardNo + 1));
  document.body.setAttribute('data-left', String(brokenLeft()));
}

function select(id) {
  if (game.state === 'won') return;
  var p = partById(id);
  var isBroken = round.broken[id] && !round.fixed[id];
  game.send(isBroken ? 'HEAR_BROKEN' : 'HEAR_FINE');
  round.selected = id;
  round.heard[id] = true;
  showPart(p, isBroken, null);
  renderList();
  highlight(id, isBroken);
  ripple(id, isBroken);
  status.textContent = p.label + '. A screen reader says ' + (isBroken ? p.badSays : p.okSays);
  speak(p.label + '. ' + (isBroken ? p.badSays : p.okSays).replace(/"/g, ''));
  if (isBroken) thud(); else chime();
}

// A hint runs the same rule the fixer in step 1 uses on this part's broken code.
// If the rule fires, the hint says so. If not, the checker can't see this problem, which is the point:
// some problems need a person. Then the part's own nudge follows.
function hintFor(p) {
  var text = '';
  var rule = null;
  if (p.rule && window.RULES) {
    for (var i = 0; i < RULES.length; i++) if (RULES[i].id === p.rule) rule = RULES[i];
  }
  if (rule && rule.find(p.badCode).length > 0) {
    text = 'The checker from step 1 flags this: ' + rule.title + ' (' + rule.wcag + '). ';
  } else {
    text = 'The step 1 checker cannot see this one. ';
  }
  return text + p.hint;
}

function showPart(p, isBroken, note) {
  var html = '<h2 tabindex="-1" id="partTitle">' + p.label + '</h2>';
  html += '<p><strong>A screen reader says:</strong> <span class="' + (isBroken ? 'bad' : 'good') + '">' + (isBroken ? p.badSays : p.okSays) + '</span></p>';
  if (isBroken) {
    html += '<p><strong>Code:</strong> <code>' + esc(p.badCode) + '</code></p><p>Which change fixes it?</p><div class="opts" role="group" aria-label="Fix options"></div><p id="feedback" role="status"></p><p><button type="button" id="hintBtn">Hint</button></p><p id="hintText" role="status"></p>';
  } else if (round.fixed[p.id]) {
    html += '<p class="good">Fixed.</p>';
  } else {
    html += '<p>This part is fine. Check the others.</p>';
  }
  if (note) html += '<p>' + note + '</p>';
  inspect.innerHTML = html;
  if (!isBroken) return;
  var hintBtn = document.getElementById('hintBtn');
  var hintText = document.getElementById('hintText');
  if (round.hinted[p.id]) hintText.textContent = hintFor(p);
  hintBtn.onclick = function () {
    round.hinted[p.id] = true;
    hintText.textContent = hintFor(p);
  };
  var opts = inspect.querySelector('.opts');
  var tried = round.wrongTried[p.id] || {};
  p.options.forEach(function (o, k) {
    var b = document.createElement('button');
    b.innerHTML = '<code>' + esc(o.code) + '</code>';
    if (tried[k]) {
      // Stays focusable (so focus is never lost) but can't be counted twice.
      b.setAttribute('aria-disabled', 'true');
      b.className = 'tried';
    }
    b.onclick = function () { choose(p, o, k, b); };
    opts.appendChild(b);
  });
}

function choose(p, o, k, btn) {
  if (game.state !== 'hearing-broken') return;
  if (btn.getAttribute('aria-disabled') === 'true') return;
  if (o.ok) {
    round.fixed[p.id] = true;
    pulse(p.id);
    chime();
    if (brokenLeft() === 0) { game.send('WIN'); win(); return; }
    game.send('FIX');
    showPart(p, false, o.why);
    renderList();
    highlight(p.id, false);
    status.textContent = 'Correct. ' + o.why;
    document.getElementById('partTitle').focus();
  } else {
    game.send('WRONG');
    thud();
    if (!round.wrongTried[p.id]) round.wrongTried[p.id] = {};
    round.wrongTried[p.id][k] = true;
    btn.setAttribute('aria-disabled', 'true');
    btn.className = 'tried';
    var fb = document.getElementById('feedback');
    fb.textContent = 'Not this one. ' + o.why;
    fb.className = 'bad';
    renderList();
  }
}

function win() {
  var last = cardNo === LEVELS.length - 1;
  level.send(last ? 'FINISH' : 'CLEAR');
  var html;
  if (last) {
    html = '<h2 tabindex="-1" id="partTitle">Complete</h2>' +
      '<p>All three cards pass. On screen, nothing changed. To a screen reader user, every card now makes sense.</p>' +
      '<p><button class="primary" id="again">Play again with new problems</button></p>';
  } else {
    html = '<h2 tabindex="-1" id="partTitle">This card passes</h2>' +
      '<p>All three problems fixed. The back of the card shows the tree with no holes.</p>' +
      '<p><button class="primary" id="next">Next card: ' + LEVELS[cardNo + 1].title + '</button></p>';
  }
  html += '<p><a href="../START_HERE.html">Back to the start</a></p>';
  inspect.innerHTML = html;
  var go = document.getElementById(last ? 'again' : 'next');
  go.onclick = last ? restartGame : nextCard;
  go.focus();
  status.textContent = last ? 'Complete. All three cards pass.' : 'Card ' + (cardNo + 1) + ' passes.';
  round.selected = null;
  renderList();
  highlight(null);
  celebrate();
  // Turn the card over so the finished tree, with no hollow nodes, is what you see.
  if (side.state === 'front') flip();
}

// Put a new card on the table. If the card is showing its back, turn it to the front.
function loadCard(n) {
  cardNo = n;
  clearEffects();
  buildCard(cardNo);
  if (side.state === 'back') flip();
  newRound();
}

function nextCard() {
  if (!level.send('NEXT')) return; // already on the way
  var n = cardNo + 1;
  travelTo(n, function () { loadCard(n); });
}

function restartGame() {
  if (!level.send('RESTART')) return;
  round.number++;
  travelTo(0, function () { loadCard(0); });
}

// ---------- the map: three stops, one tile ----------
// The tile glides along the track to the next card, and the card loads when it lands.
//
//   resting --GO--> traveling --ARRIVE--> resting
//
// With reduced motion the tile jumps, so ARRIVE happens straight away.
var travel = createMachine('travel', 'resting', {
  'resting':   { GO: 'traveling' },
  'traveling': { ARRIVE: 'resting' }
});
var mapList = document.getElementById('map');
var tile = document.getElementById('tile');
var onArrive = null;

function renderMap() {
  mapList.innerHTML = '';
  LEVELS.forEach(function (lv, i) {
    var li = document.createElement('li');
    var done = i < cardNo || level.state === 'finished' || (i === cardNo && level.state === 'cleared');
    li.className = i === cardNo ? 'here' : (done ? 'done' : 'ahead');
    if (i === cardNo) li.setAttribute('aria-current', 'step');
    li.innerHTML = '<span class="dot" aria-hidden="true">' + (done ? '✓' : (i + 1)) + '</span>' +
      '<span class="name">Card ' + (i + 1) + ': ' + lv.title + '</span>' +
      '<span class="teach">' + lv.teaches + (done ? ' · passed' : '') + '</span>';
    mapList.appendChild(li);
  });
}

// Tile position: the middle of stop n, as a share of the track width.
function placeTile(n) {
  tile.style.left = ((n * 2 + 1) / (LEVELS.length * 2) * 100) + '%';
}

function travelTo(n, then) {
  if (!travel.send('GO')) return;
  onArrive = then;
  status.textContent = 'Moving to card ' + (n + 1) + ': ' + LEVELS[n].title + '.';
  placeTile(n);
  if (reduceMotion) arrive();
}

function arrive() {
  if (!travel.send('ARRIVE')) return;
  var fn = onArrive; onArrive = null;
  if (fn) fn();
}

tile.addEventListener('transitionend', function (e) { if (e.propertyName === 'left') arrive(); });
tile.addEventListener('transitioncancel', arrive);
placeTile(0);

// Effects belong to the old card's meshes, so they are dropped when the card changes.
function clearEffects() {
  pulses = []; ripples = []; glows = [];
}

function newRound() {
  game.send('NEW_ROUND');
  round.broken = pickBroken();
  round.fixed = {}; round.heard = {}; round.wrongTried = {}; round.selected = null; round.hinted = {};
  document.body.setAttribute('data-round', String(round.number));
  inspect.innerHTML = '<h2 tabindex="-1" id="partTitle">Find the three problems</h2><p>The card looks finished. Three of its five parts are broken for screen reader users. Choose a part to hear what a screen reader says, then pick the fix.</p>';
  renderList();
  refreshBadges();
  highlight(null);
  if (round.number > 1) listBox.querySelector('button').focus();
}

function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }


// ---------- turning the card over ----------
// The card has two sides. Turning takes a moment (instant with reduced motion),
// and FLIP is ignored while a turn is still happening.
//
//   front --FLIP--> turning-to-back --DONE--> back
//   back  --FLIP--> turning-to-front --DONE--> front
var side = createMachine('side', 'front', {
  'front':            { FLIP: 'turning-to-back' },
  'turning-to-back':  { DONE: 'back' },
  'back':             { FLIP: 'turning-to-front' },
  'turning-to-front': { DONE: 'front' }
});
var flipBtn = document.getElementById('flip');
var treeBox = document.getElementById('treeBox');
var turn = { t: 1, from: 0, to: 0 }; // t goes 0 to 1 during a turn

function flip() {
  if (!side.send('FLIP')) return;
  turn.from = side.state === 'turning-to-back' ? 0 : Math.PI;
  turn.to = side.state === 'turning-to-back' ? Math.PI : 0;
  turn.t = 0;
  if (reduceMotion || !renderer) finishTurn();
}

function finishTurn() {
  turn.t = 1;
  if (cardGroup) { cardGroup.rotation.y = turn.to; cardGroup.position.z = 0; }
  side.send('DONE');
}

side.onChange(function (to) {
  var onBack = to === 'back' || to === 'turning-to-back';
  flipBtn.textContent = onBack ? 'Turn to the front (F)' : 'Turn the card over (F)';
  treeBox.hidden = to !== 'back';
  if (to === 'back') status.textContent = 'Back of the card: the accessibility tree. This is what a screen reader reads.';
  if (to === 'front') status.textContent = 'Front of the card: what everyone sees.';
});

var muteBtn = document.getElementById('mute');
muteBtn.addEventListener('click', toggleVoice);
onVoiceChange(function (to) {
  muteBtn.setAttribute('aria-pressed', String(to === 'muted'));
  muteBtn.textContent = to === 'muted' ? 'Sound is off (M)' : 'Sound is on (M)';
  status.textContent = to === 'muted' ? 'Sound off.' : 'Sound on.';
});
flipBtn.addEventListener('click', flip);
document.addEventListener('keydown', function (e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'f' || e.key === 'F') flip();
  if (e.key === 'm' || e.key === 'M') toggleVoice();
});

// Called every frame from loop(). Smooth start and stop, and the card lifts a little mid-turn.
function stepTurn(dt) {
  if (turn.t >= 1 || !cardGroup) return;
  turn.t = Math.min(1, turn.t + dt / 0.75);
  var e = turn.t < 0.5 ? 4 * turn.t * turn.t * turn.t : 1 - Math.pow(-2 * turn.t + 2, 3) / 2;
  cardGroup.rotation.y = turn.from + (turn.to - turn.from) * e;
  cardGroup.position.z = Math.sin(turn.t * Math.PI) * 60;
  if (turn.t >= 1) finishTurn();
}

// ---------- Three.js: the card is a group of flat planes, seen through a perspective camera ----------
// Everything that belongs to the card (parts, badges, ring, ripples, glow) goes in cardGroup,
// so the whole card can later be turned over as one object.
var renderer, scene, camera, cardGroup, meshes = {}, badges = {}, ring, pulses = [];
var FOV = 20, HALF = 260; // HALF: half the height of the area the camera must fit, in card units

function tex(draw, w, h) {
  var c = document.createElement('canvas');
  c.width = w * 2; c.height = h * 2;
  var g = c.getContext('2d');
  g.scale(2, 2);
  draw(g, w, h);
  var t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function plane(w, h, texture, color) {
  var m = new THREE.MeshBasicMaterial(texture ? { map: texture, transparent: true } : { color: color, transparent: true });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
}

// ---------- drawing the parts of the cards ----------
// Icons are from the Lucide icon set (ISC licence). Each one is a list of SVG paths on a 24 x 24 grid.
function circlePath(cx, cy, r) {
  return 'M' + (cx - r) + ' ' + cy + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0';
}
var ICONS = {
  mail: ['M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'm22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7'],
  send: ['M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z', 'm21.854 2.147-10.94 10.939'],
  info: [circlePath(12, 12, 10), 'M12 16v-4', 'M12 8h.01'],
  search: [circlePath(11, 11, 8), 'm21 21-4.3-4.3'],
  cart: [circlePath(8, 21, 1), circlePath(19, 21, 1), 'M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  alert: [circlePath(12, 12, 10), 'M12 8v4', 'M12 16h.01']
};

// Draw one icon with its top-left corner at x, y, size pixels wide.
function icon(g, name, x, y, size, color, width) {
  g.save();
  g.translate(x, y);
  g.scale(size / 24, size / 24);
  g.strokeStyle = color;
  g.lineWidth = width || 2;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  var paths = ICONS[name];
  for (var i = 0; i < paths.length; i++) g.stroke(new Path2D(paths[i]));
  g.restore();
}

// A text field: white, rounded, thin grey border, with grey placeholder text (or dark text for a filled value).
function field(g, w, h, text, filled) {
  g.fillStyle = '#ffffff';
  roundRect(g, 1, 1, w - 2, h - 2, 9); g.fill();
  g.lineWidth = 1.5; g.strokeStyle = '#d4d4d8';
  roundRect(g, 1, 1, w - 2, h - 2, 9); g.stroke();
  g.fillStyle = filled ? '#18181b' : '#a1a1aa';
  g.font = '400 18px ' + SANS; g.textBaseline = 'middle';
  g.fillText(text, 16, h / 2 + 1);
}

// A small grey rounded square behind an icon, like an icon button in a nav bar.
function iconButton(g, w, h, name) {
  g.fillStyle = '#f4f4f5';
  roundRect(g, 0, 0, w, h, 12); g.fill();
  icon(g, name, (w - 26) / 2, (h - 26) / 2, 26, '#18181b', 2);
}

var DRAW = {
  // ---- card 1: newsletter
  img: function (g, w, h) {
    g.fillStyle = '#fef3c7'; g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 2, 0, Math.PI * 2); g.fill();
    icon(g, 'mail', w / 2 - 30, h / 2 - 30, 60, '#b45309', 1.6);
  },
  heading: function (g, w, h) {
    g.fillStyle = '#18181b'; g.font = '600 26px ' + SANS; g.textBaseline = 'middle';
    g.fillText('Weekly accessibility tips', 4, h / 2);
  },
  input: function (g, w, h) { field(g, w, h, 'Email address', false); },
  button: function (g, w, h) {
    g.fillStyle = '#2563eb';
    roundRect(g, 0, 0, w, h, 12); g.fill();
    icon(g, 'send', (w - 26) / 2, (h - 26) / 2, 26, '#ffffff', 2);
  },
  link: function (g, w, h) { icon(g, 'info', 4, 4, w - 8, '#2563eb', 2); },
  // ---- card 2: sign-in form
  signinTitle: function (g, w, h) {
    g.fillStyle = '#18181b'; g.font = '600 28px ' + SANS; g.textBaseline = 'middle';
    g.fillText('Sign in', 4, h / 2);
  },
  signinEmail: function (g, w, h) { field(g, w, h, 'Email', false); },
  signinPassword: function (g, w, h) { field(g, w, h, '••••••••', true); },
  signinError: function (g, w, h) {
    icon(g, 'alert', 4, (h - 18) / 2, 18, '#b91c1c', 2);
    g.fillStyle = '#b91c1c'; g.font = '500 17px ' + SANS; g.textBaseline = 'middle';
    g.fillText('Wrong password', 30, h / 2 + 1);
  },
  signinButton: function (g, w, h) {
    g.fillStyle = '#18181b';
    roundRect(g, 0, 0, w, h, 10); g.fill();
    g.fillStyle = '#fafafa'; g.font = '600 20px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('Sign in', w / 2, h / 2 + 1);
  },
  // ---- card 3: nav bar
  navLogo: function (g, w, h) {
    g.fillStyle = '#18181b';
    roundRect(g, 0, 0, w, h, 16); g.fill();
    g.fillStyle = '#fafafa'; g.font = '700 30px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('A', w / 2, h / 2 + 2);
  },
  navLang: function (g, w, h) {
    g.fillStyle = '#f4f4f5';
    roundRect(g, 1, 1, w - 2, h - 2, h / 2 - 1); g.fill();
    g.lineWidth = 1.5; g.strokeStyle = '#e4e4e7';
    roundRect(g, 1, 1, w - 2, h - 2, h / 2 - 1); g.stroke();
    g.fillStyle = '#18181b'; g.font = '600 15px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('EN', w / 2, h / 2 + 1);
  },
  navSearch: function (g, w, h) { iconButton(g, w, h, 'search'); },
  navCart: function (g, w, h) {
    iconButton(g, w, h, 'cart');
    g.fillStyle = '#dc2626'; g.beginPath(); g.arc(w - 9, 9, 9, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.font = '700 12px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('2', w - 9, 10);
  },
  navMenu: function (g, w, h) { iconButton(g, w, h, 'menu'); }
};

function badgeTex(kind) {
  return tex(function (g, w, h) {
    g.fillStyle = kind === 'fixed' ? '#16a34a' : '#a1a1aa';
    g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 1, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 3.5; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(9, h / 2 + 1); g.lineTo(w / 2 - 2, h - 10); g.lineTo(w - 8, 10); g.stroke();
  }, 32, 32);
}
var BADGE_FIXED, BADGE_FINE;

// The front of the card: a white rounded card with a thin border and a soft shadow under it.
// The texture is bigger than the card so the shadow has room.
var CARD_W = 392, CARD_H = 452, CARD_PAD = 36;
function cardFrontTex() {
  return tex(function (g, w, h) {
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.10)'; g.shadowBlur = 28; g.shadowOffsetY = 10;
    g.fillStyle = '#ffffff';
    roundRect(g, CARD_PAD, CARD_PAD, CARD_W, CARD_H, 22); g.fill();
    g.restore();
    g.lineWidth = 1.5; g.strokeStyle = '#e4e4e7';
    roundRect(g, CARD_PAD, CARD_PAD, CARD_W, CARD_H, 22); g.stroke();
  }, CARD_W + CARD_PAD * 2, CARD_H + CARD_PAD * 2);
}

// A rounded outline, used for the selection marker and the win glow.
function outlineTex(w, h, color, width) {
  return tex(function (g, cw, ch) {
    g.lineWidth = width; g.strokeStyle = color;
    roundRect(g, width, width, cw - width * 2, ch - width * 2, 14); g.stroke();
  }, w, h);
}

// Empty the card group and draw the parts of one level into it.
function buildCard(levelIndex) {
  while (cardGroup.children.length) cardGroup.remove(cardGroup.children[0]);
  meshes = {}; badges = {};

  var card = plane(CARD_W + CARD_PAD * 2, CARD_H + CARD_PAD * 2, cardFrontTex()); card.position.set(0, 0, -1); cardGroup.add(card);

  // The nav bar sits on top of a page. Grey placeholder blocks hint at that page below it.
  // They are only a picture: no words and nothing to click, so the HTML list stays complete.
  if (LEVELS[levelIndex].id === 'nav') {
    var page = plane(330, 190, tex(function (g, w, h) {
      g.fillStyle = '#e4e4e7'; g.fillRect(0, 0, w, 1.5);
      g.fillStyle = '#f4f4f5';
      roundRect(g, 0, 22, w, 96, 12); g.fill();
      roundRect(g, 0, 132, w * 0.7, 14, 7); g.fill();
      roundRect(g, 0, 156, w * 0.45, 14, 7); g.fill();
    }, 330, 190));
    page.position.set(0, -110, -0.5);
    cardGroup.add(page);
  }

  LEVELS[levelIndex].parts.forEach(function (p) {
    var draw = DRAW[p.draw] || function (g, w, h) { g.fillStyle = '#d4d4d8'; g.fillRect(0, 0, w, h); };
    var m = plane(p.w, p.h, tex(draw, p.w, p.h));
    m.position.set(p.x || 0, p.y, 0);
    m.userData.id = p.id;
    cardGroup.add(m);
    meshes[p.id] = m;
    var b = plane(26, 26, BADGE_FIXED);
    b.position.set((p.x || 0) + p.w / 2 + 2, p.y + p.h / 2 + 2, 1);
    b.visible = false;
    cardGroup.add(b);
    badges[p.id] = b;
  });

  // Selection marker: a rounded outline around the selected part. Its texture is made when a part is selected.
  ring = plane(1, 1, null, 0xffffff);
  ring.visible = false;
  cardGroup.add(ring);

  buildTree(levelIndex);
}

// ---------- the back of the card: its accessibility tree ----------
// One sphere per part. Solid green = the part has a good role and name.
// Hollow red ring = broken, so the tree has a hole where a name should be.
var treeNodes = {}, treeLabels = {};
var BACK_BG = '#18181b';
var SPHERE = new THREE.SphereGeometry(13, 24, 16);
var NODE_OK = new THREE.MeshLambertMaterial({ color: 0x22c55e });
var SPHERE_HOLLOW = new THREE.RingGeometry(9, 13, 48); // a ring: the node is there but empty inside
var NODE_BROKEN = new THREE.MeshBasicMaterial({ color: 0xf87171, side: THREE.DoubleSide });

function labelTex(text, color) {
  return tex(function (g, w, h) {
    g.fillStyle = BACK_BG; g.fillRect(0, 0, w, h);
    // Shrink the text until it fits, so long names are never cut off.
    var size = 13;
    g.font = '500 ' + size + 'px ' + MONO;
    while (g.measureText(text).width > w - 4 && size > 9) {
      size -= 0.5;
      g.font = '500 ' + size + 'px ' + MONO;
    }
    g.fillStyle = color; g.textBaseline = 'middle';
    g.fillText(text, 2, h / 2);
  }, 262, 30);
}

function buildTree(levelIndex) {
  treeNodes = {}; treeLabels = {};
  var lv = LEVELS[levelIndex];
  // The back group is turned half a circle, so it faces away until the card flips.
  var back = new THREE.Group();
  back.rotation.y = Math.PI;
  back.position.z = -3;
  cardGroup.add(back);
  back.add(plane(CARD_W, CARD_H, tex(function (g, w, h) {
    g.fillStyle = BACK_BG; roundRect(g, 0, 0, w, h, 22); g.fill();
  }, CARD_W, CARD_H)));

  var title = plane(262, 30, labelTex('Accessibility tree', '#a1a1aa'));
  title.position.set(-35, 195, 1); back.add(title);

  // Root node and the line that joins it to every part.
  var root = new THREE.Mesh(SPHERE, NODE_OK);
  root.position.set(-150, 150, 14); back.add(root);
  var rootLabel = plane(262, 30, labelTex(lv.treeRoot, '#ffffff'));
  rootLabel.position.set(1, 150, 1); back.add(rootLabel);

  var lineMat = new THREE.LineBasicMaterial({ color: 0x52525b });
  var pts = [new THREE.Vector3(-150, 150, 2), new THREE.Vector3(-150, 150 - 70 * lv.parts.length, 2)];
  lv.parts.forEach(function (p, i) {
    var y = 80 - 70 * i;
    pts[1].y = y;
    var arm = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-150, y, 2), new THREE.Vector3(-110, y, 2)]);
    back.add(new THREE.Line(arm, lineMat));
    var node = new THREE.Mesh(SPHERE, NODE_OK);
    node.position.set(-100, y, 14);
    back.add(node);
    node.userData.id = p.id; // clicking a node selects that part, same as the front
    treeNodes[p.id] = node;
    var label = plane(262, 30, null, 0x22263a);
    label.position.set(51, y, 1);
    back.add(label);
    treeLabels[p.id] = label;
  });
  back.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));

  var light = new THREE.DirectionalLight(0xffffff, 2.2);
  light.position.set(-200, 300, -600); // shines on the back side
  cardGroup.add(light);
  cardGroup.add(new THREE.AmbientLight(0xffffff, 0.8));
}

// The words of one tree row. Used by the 3D label and the HTML list, so both always match.
function treeRow(p) {
  var broken = round.broken[p.id] && !round.fixed[p.id];
  return { broken: broken, text: p.role + '  ' + (broken ? p.nameBefore : p.nameAfter) };
}

function refreshTree() {
  var list = document.getElementById('tree');
  if (list) {
    list.innerHTML = '';
    parts().forEach(function (p) {
      var row = treeRow(p);
      var li = document.createElement('li');
      li.textContent = row.text + (row.broken ? ' (broken)' : '');
      li.className = row.broken ? 'broken' : 'ok';
      list.appendChild(li);
    });
  }
  if (!renderer) return;
  parts().forEach(function (p) {
    var row = treeRow(p);
    treeNodes[p.id].material = row.broken ? NODE_BROKEN : NODE_OK;
    treeNodes[p.id].geometry = row.broken ? SPHERE_HOLLOW : SPHERE;
    var old = treeLabels[p.id].material.map;
    treeLabels[p.id].material.map = labelTex(row.text, row.broken ? '#fca5a5' : '#fafafa');
    treeLabels[p.id].material.transparent = true;
    treeLabels[p.id].material.color.set(0xffffff);
    treeLabels[p.id].material.needsUpdate = true;
    if (old) old.dispose();
  });
}

function initScene() {
  try { renderer = new THREE.WebGLRenderer({ antialias: true }); }
  catch (e) { stage.innerHTML = '<p style="padding:20px">The picture of the card needs WebGL. The list of parts on the left plays the whole game without it.</p>'; return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0xfafafa);
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(FOV, 1, 10, 5000);
  cardGroup = new THREE.Group();
  scene.add(cardGroup);
  BADGE_FIXED = badgeTex('fixed'); BADGE_FINE = badgeTex('fine');
  buildCard(cardNo);

  renderer.domElement.addEventListener('click', onClick);
  renderer.domElement.addEventListener('pointerdown', function (e) { drag.x = e.clientX; drag.on = true; drag.used = false; });
  window.addEventListener('pointermove', function (e) {
    if (drag.on && !drag.used && Math.abs(e.clientX - drag.x) > 40) { drag.used = true; flip(); }
  });
  window.addEventListener('pointerup', function () { drag.on = false; });
  window.addEventListener('resize', resize);
  resize();
  requestAnimationFrame(loop);
}

function resize() {
  if (!renderer) return;
  var w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  var aspect = w / h;
  camera.aspect = aspect;
  // Move the camera back until HALF fits: tan(fov/2) = HALF / distance.
  var dist = HALF / Math.tan((FOV / 2) * Math.PI / 180);
  if (aspect < 1) dist = dist / aspect; // narrow screen: fit the width instead
  camera.position.set(0, 0, dist);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
}

var drag = { on: false, used: false, x: 0 }; // a sideways drag of more than 40px turns the card

function onClick(e) {
  if (drag.used) { drag.used = false; return; } // that was a drag, not a click
  var r = renderer.domElement.getBoundingClientRect();
  var v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  var ray = new THREE.Raycaster();
  ray.setFromCamera(v, camera);
  var targets = Object.keys(meshes).map(function (k) { return meshes[k]; })
    .concat(Object.keys(treeNodes).map(function (k) { return treeNodes[k]; }));
  var hits = ray.intersectObjects(targets);
  if (hits.length) select(hits[0].object.userData.id);
}

function highlight(id, isBroken) {
  if (!renderer) return;
  if (!id) { ring.visible = false; return; }
  var p = parts().filter(function (x) { return x.id === id; })[0];
  var w = p.w + 20, h = p.h + 20;
  var old = ring.material.map;
  ring.material.map = outlineTex(w, h, isBroken ? '#dc2626' : '#2563eb', 3);
  ring.material.needsUpdate = true;
  if (old) old.dispose();
  ring.scale.set(w, h, 1);
  ring.position.set(p.x || 0, p.y, 2);
  ring.visible = true;
  refreshBadges();
}

function refreshBadges() {
  if (!renderer) return;
  parts().forEach(function (p) {
    var b = badges[p.id];
    if (round.fixed[p.id]) { b.material.map = BADGE_FIXED; b.visible = true; }
    else if (round.heard[p.id] && !round.broken[p.id]) { b.material.map = BADGE_FINE; b.visible = true; }
    else b.visible = false;
    b.material.needsUpdate = true;
  });
}

function pulse(id) {
  refreshBadges();
  if (!renderer || reduceMotion) return;
  pulses.push({ id: id, t: 0 });
}

// Sound ripple: a thin ring spreads out from the part you inspect (red if broken, green if fine).
var ripples = [];
function ripple(id, isBroken) {
  if (!renderer) return;
  var p = partById(id);
  var count = reduceMotion ? 1 : 2;
  for (var i = 0; i < count; i++) {
    var ring = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 96), new THREE.MeshBasicMaterial({ color: isBroken ? 0xdc2626 : 0x16a34a, transparent: true, opacity: 0 }));
    ring.position.set(p.x || 0, p.y, 3);
    cardGroup.add(ring);
    ripples.push({ mesh: ring, t: -i * 0.3, base: Math.max(p.w, p.h) / 2 + 10 });
  }
}

// Win: a soft green outline glows around the card and fades as it grows. No confetti, no fanfare.
var glows = [];
function celebrate() {
  if (!renderer || reduceMotion) return;
  var m = plane(CARD_W + 24, CARD_H + 24, outlineTex(CARD_W + 24, CARD_H + 24, '#16a34a', 4));
  m.position.z = 3;
  cardGroup.add(m);
  glows.push({ mesh: m, t: 0 });
}

// Every effect runs on seconds, not frames, so it looks the same on a 60 Hz or a 120 Hz screen.
var lastTime = performance.now();
function loop() {
  requestAnimationFrame(loop);
  var now = performance.now();
  var dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  stepTurn(dt);

  for (var r = ripples.length - 1; r >= 0; r--) {
    var rp = ripples[r];
    rp.t += dt / 0.9; // each ring lasts 0.9 seconds
    if (rp.t < 0) continue;
    var t = Math.min(rp.t, 1);
    var out = 1 - (1 - t) * (1 - t); // fast at first, then slowing
    var sc = rp.base * (reduceMotion ? 1.2 : 1 + out * 0.7);
    rp.mesh.scale.set(sc, sc, 1);
    rp.mesh.material.opacity = 0.7 * Math.pow(1 - t, 1.5);
    if (rp.t >= 1) { cardGroup.remove(rp.mesh); rp.mesh.geometry.dispose(); ripples.splice(r, 1); }
  }

  for (var c = glows.length - 1; c >= 0; c--) {
    var gl = glows[c];
    gl.t += dt / 1.1;
    var gt = Math.min(gl.t, 1);
    var grow = 1 + (1 - (1 - gt) * (1 - gt)) * 0.06;
    gl.mesh.scale.set(grow, grow, 1);
    gl.mesh.material.opacity = Math.sin(gt * Math.PI) * 0.9; // fades in, then out
    if (gl.t >= 1) { cardGroup.remove(gl.mesh); glows.splice(c, 1); }
  }

  for (var i = pulses.length - 1; i >= 0; i--) {
    var pu = pulses[i];
    pu.t += dt / 0.35;
    var s = 1 + Math.sin(Math.min(pu.t, 1) * Math.PI) * 0.08;
    meshes[pu.id].scale.set(s, s, 1);
    badges[pu.id].scale.set(s * 1.2, s * 1.2, 1);
    if (pu.t >= 1) { meshes[pu.id].scale.set(1, 1, 1); badges[pu.id].scale.set(1, 1, 1); pulses.splice(i, 1); }
  }
  renderer.render(scene, camera);
}

initScene();
refreshTree();
window.A11yFixPath = window.A11yFixPath || {};
window.A11yFixPath.cardGroup = cardGroup;
window.A11yFixPath.levels = LEVELS; // tests read the right answers from here
window.A11yFixPath.round = round; // lets tests and the console turn the card
newRound();
