const { Engine, World, Bodies, Body } = window.Matter;
const scene = document.querySelector("#scene");
const fallingText = document.querySelector("#falling-text");
const panWhiteText = document.querySelector("#pan-white-text");
const panImage = document.querySelector("#pan-image");
const panTrigger = document.querySelector("#pan-trigger");
const quoteLibrary = document.querySelector("#quote-library");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const quotes = [...quoteLibrary.content.querySelectorAll(".voice")].map((article) => ({
  href: article.querySelector(".voice-link").href,
  language: article.querySelector(".quote-text").lang,
  sourceText: article.querySelector(".quote-text").textContent.trim(),
  translation: article.querySelector(".quote-translation").textContent.trim(),
}));

const engine = Engine.create({ enableSleeping: false });
engine.gravity.x = 0;
engine.gravity.y = 0;
engine.gravity.scale = 0;
engine.positionIterations = 8;
engine.velocityIterations = 6;

const fallingItems = [];
let panWalls = [];
let nextQuote = 0;
let lastFrameTime = 0;
let audioContext;
let guzhengWave;
let nextGuzhengNote = 0;
let nextStackTop = Infinity;
let queuedQuotes = 0;
let waitingForPan = false;
let panClearedStack = false;
const guzhengNotes = [
  293.66, 440, 523.25, 440, 587.33, 523.25, 440, 392,
  349.23, 392, 440, 523.25, 440, 392, 349.23, 293.66,
  392, 440, 523.25, 587.33, 523.25, 440, 392, 349.23,
  293.66, 349.23, 392, 440, 392, 349.23, 293.66, 293.66,
];

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function measureText(text, language, translation = false) {
  const span = document.createElement("span");
  span.className = translation ? "falling-line__text falling-line__text--translation" : "falling-line__text";
  span.lang = language;
  span.textContent = text;
  span.style.position = "fixed";
  span.style.left = "-10000px";
  span.style.top = "0";
  span.style.visibility = "hidden";
  fallingText.append(span);
  const bounds = span.getBoundingClientRect();
  const size = { width: bounds.width, height: bounds.height };
  span.remove();
  return size;
}

function tokenize(text, language) {
  const segments = [...new Intl.Segmenter(language, { granularity: "word" }).segment(text)];
  const tokens = [];

  for (const { segment } of segments) {
    if (/^\s+$/u.test(segment) && tokens.length) {
      tokens[tokens.length - 1] += segment;
    } else if (/^[\p{P}\p{S}]+$/u.test(segment) && tokens.length) {
      tokens[tokens.length - 1] += segment;
    } else {
      tokens.push(segment);
    }
  }

  return tokens;
}

function makeRows(text, language, translation, maxWidth) {
  const rows = [];
  let current = "";

  for (const token of tokenize(text, language)) {
    const candidate = current + token;
    if (!current || measureText(candidate, language, translation).width <= maxWidth) {
      current = candidate;
      continue;
    }

    rows.push(current);
    current = token;
  }

  if (current) rows.push(current);

  return rows.map((rowText) => ({
    text: rowText,
    language,
    translation,
    tokens: tokenize(rowText, language),
    ...measureText(rowText, language, translation),
  }));
}

function makeQuoteLayout(quote, stackBottom = null) {
  const maxWidth = Math.min(window.innerWidth * (window.innerWidth < 640 ? 0.86 : 0.72), 980);
  const sourceRows = makeRows(quote.sourceText, quote.language, false, maxWidth);
  const translationRows = makeRows(quote.translation, "zh-CN", true, maxWidth);
  const rows = [...sourceRows, ...translationRows];
  const blockWidth = Math.max(...rows.map((row) => row.width));
  const lineGap = Math.max(4, window.innerHeight * 0.006);
  const translationGap = Math.max(12, window.innerHeight * 0.018);
  const blockHeight = rows.reduce((height, row, index) => {
    const gap = index === sourceRows.length ? translationGap : index ? lineGap : 0;
    return height + row.height + gap;
  }, 0);
  let y = stackBottom === null
    ? window.innerHeight * 0.79 - blockHeight / 2
    : stackBottom - blockHeight;
  const top = y;
  const left = (window.innerWidth - blockWidth) / 2;

  const positionedRows = rows.map((row, index) => {
    if (index === sourceRows.length) y += translationGap;
    else if (index) y += lineGap;

    const positionedRow = {
      ...row,
      targetX: left + row.width / 2,
      targetY: y + row.height / 2,
    };
    y += row.height;
    return positionedRow;
  });

  return { rows: positionedRows, top, blockHeight };
}

function makeLineLink(row, quote) {
  const anchor = document.createElement("a");
  anchor.className = "falling-line";
  anchor.href = quote.href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.style.left = `${row.targetX}px`;
  anchor.style.top = "0px";

  const text = document.createElement("span");
  text.className = row.translation
    ? "falling-line__text falling-line__text--translation"
    : "falling-line__text";
  text.lang = row.language;
  text.textContent = row.text;
  anchor.append(text);
  fallingText.append(anchor);

  const whiteText = text.cloneNode(true);
  const whiteLine = document.createElement("span");
  whiteLine.className = "white-line";
  whiteLine.style.left = `${row.targetX}px`;
  whiteLine.style.top = "0px";
  whiteLine.append(whiteText);
  panWhiteText.append(whiteLine);

  return {
    anchor,
    whiteLine,
    width: Math.max(anchor.offsetWidth, 2),
    height: anchor.offsetHeight,
  };
}

function addLine(row, quote, travelPixels) {
  const line = makeLineLink(row, quote);
  const { anchor, whiteLine, width, height } = line;
  const startX = row.targetX;
  const targetX = clamp(startX, width / 2 + 12, window.innerWidth - width / 2 - 12);
  const initialY = row.targetY - travelPixels;
  const body = Bodies.rectangle(targetX, initialY, width, height, {
    label: "falling sentence line",
    friction: 0.26,
    frictionAir: 0,
    restitution: 0.06,
    sleepThreshold: Infinity,
    collisionFilter: { group: -1 },
  });

  anchor.style.left = `${targetX}px`;
  anchor.style.top = `${initialY}px`;
  whiteLine.style.left = `${targetX}px`;
  whiteLine.style.top = `${initialY}px`;

  const item = {
    body,
    anchor,
    whiteLine,
    width,
    height,
    row,
    quote,
    type: "line",
    targetX,
    targetY: row.targetY,
    landed: false,
    tossed: false,
  };
  Body.setVelocity(body, { x: 0, y: 5.1 });
  fallingItems.push(item);
  World.add(engine.world, body);
}

function scatterLine(line) {
  World.remove(engine.world, line.body);
  line.anchor.remove();
  line.whiteLine.remove();
  fallingItems.splice(fallingItems.indexOf(line), 1);

  let x = line.body.position.x - line.width / 2;
  const y = line.body.position.y;

  for (const text of line.row.tokens) {
    const row = {
      text,
      language: line.row.language,
      translation: line.row.translation,
    };
    const word = makeLineLink(row, line.quote);
    const centerX = x + word.width / 2;
    const body = Bodies.rectangle(centerX, y, word.width, word.height, {
      label: "scattered recipe word",
      friction: 0.3,
      frictionAir: 0.006,
      restitution: 0.42,
      sleepThreshold: 120,
    });
    const item = {
      body,
      anchor: word.anchor,
      whiteLine: word.whiteLine,
      width: word.width,
      height: word.height,
      type: "word",
      landed: false,
      tossed: true,
    };

    Body.setAngle(body, (Math.random() - 0.5) * 0.32);
    Body.setVelocity(body, {
      x: (Math.random() - 0.5) * 14,
      y: -(11 + Math.random() * 8),
    });
    Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.14);
    fallingItems.push(item);
    World.add(engine.world, body);
    x += word.width;
  }
}

function tossWord(item) {
  Body.setStatic(item.body, false);
  Body.setVelocity(item.body, {
    x: (Math.random() - 0.5) * 16,
    y: -(12 + Math.random() * 9),
  });
  Body.setAngularVelocity(item.body, (Math.random() - 0.5) * 0.15);
  item.landed = false;
  item.tossed = true;
}

function makeQuoteFall() {
  if (waitingForPan) {
    queuedQuotes += 1;
    return;
  }

  const quote = quotes[nextQuote];
  const layout = makeQuoteLayout(quote, Number.isFinite(nextStackTop) ? nextStackTop : null);
  if (layout.top < 12) {
    waitingForPan = true;
    queuedQuotes += 1;
    return;
  }

  nextQuote = (nextQuote + 1) % quotes.length;
  const rows = layout.rows;
  nextStackTop = layout.top - Math.max(18, window.innerHeight * 0.022);
  const travelPixels = Math.max(window.innerHeight * 1.5, 900);

  for (const row of rows) {
    addLine(row, quote, travelPixels);
  }
}

function setPanWalls() {
  for (const wall of panWalls) World.remove(engine.world, wall);

  const width = window.innerWidth;
  const height = window.innerHeight;
  const wallOptions = { isStatic: true, friction: 0.72, restitution: 0.38 };
  const floor = Bodies.rectangle(width * 0.46, height + 14, width * 0.76, 28, wallOptions);
  const leftRim = Bodies.rectangle(width * 0.105, height * 0.9, width * 0.3, 24, {
    ...wallOptions,
    angle: 0.85,
  });
  const rightRim = Bodies.rectangle(width * 0.78, height * 0.9, width * 0.3, 24, {
    ...wallOptions,
    angle: -0.85,
  });
  panWalls = [floor, leftRim, rightRim];
  World.add(engine.world, panWalls);
}

function playGuzhengNote() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;

  audioContext ??= new AudioContext();
  if (audioContext.state === "suspended") void audioContext.resume();

  guzhengWave ??= audioContext.createPeriodicWave(
    new Float32Array([0, 0, 0, 0, 0, 0]),
    new Float32Array([0, 1, 0.44, 0.2, 0.09, 0.04]),
  );

  const frequency = guzhengNotes[nextGuzhengNote];
  nextGuzhengNote = (nextGuzhengNote + 1) % guzhengNotes.length;
  const now = audioContext.currentTime;
  const master = audioContext.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.7, now + 0.012);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 1.65);
  master.connect(audioContext.destination);

  const string = audioContext.createOscillator();
  const stringGain = audioContext.createGain();
  const tone = audioContext.createBiquadFilter();
  string.setPeriodicWave(guzhengWave);
  string.frequency.setValueAtTime(frequency, now);
  string.frequency.exponentialRampToValueAtTime(frequency * 0.99, now + 0.055);
  tone.type = "lowpass";
  tone.frequency.setValueAtTime(4200, now);
  stringGain.gain.setValueAtTime(0.0001, now);
  stringGain.gain.linearRampToValueAtTime(0.2, now + 0.008);
  stringGain.gain.exponentialRampToValueAtTime(0.032, now + 0.18);
  stringGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.6);
  string.connect(tone);
  tone.connect(stringGain);
  stringGain.connect(master);
  string.onended = () => {
    string.disconnect();
    tone.disconnect();
    stringGain.disconnect();
    master.disconnect();
  };
  string.start(now);
  string.stop(now + 1.62);
}

function playPanSound() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;

  audioContext ??= new AudioContext();
  if (audioContext.state === "suspended") void audioContext.resume();
  const now = audioContext.currentTime;
  const master = audioContext.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.68, now + 0.025);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
  master.connect(audioContext.destination);

  const noise = audioContext.createBufferSource();
  const noiseBuffer = audioContext.createBuffer(1, audioContext.sampleRate, audioContext.sampleRate);
  const samples = noiseBuffer.getChannelData(0);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = Math.random() * 2 - 1;
  }
  noise.buffer = noiseBuffer;

  const filter = audioContext.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(300, now);
  filter.frequency.exponentialRampToValueAtTime(1500, now + 0.24);
  filter.frequency.exponentialRampToValueAtTime(260, now + 0.9);

  const whooshGain = audioContext.createGain();
  whooshGain.gain.setValueAtTime(0.0001, now);
  whooshGain.gain.exponentialRampToValueAtTime(0.08, now + 0.12);
  whooshGain.gain.setValueAtTime(0.08, now + 0.28);
  whooshGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
  noise.connect(filter);
  filter.connect(whooshGain);
  whooshGain.connect(master);
  noise.start(now);
  noise.stop(now + 1);
  noise.onended = () => {
    master.disconnect();
  };
}

function shakePan() {
  const panFrames = [
    { transform: "translate(-50%, 0) rotate(0deg)" },
    { transform: "translate(-50%, 1.4vh) rotate(-1.6deg)", offset: 0.2 },
    { transform: "translate(-50%, -4.8vh) rotate(5deg)", offset: 0.4 },
    { transform: "translate(-50%, -2.8vh) rotate(3deg)", offset: 0.56 },
    { transform: "translate(-50%, 0.8vh) rotate(-0.8deg)", offset: 0.76 },
    { transform: "translate(-50%, -0.35vh) rotate(0.35deg)", offset: 0.9 },
    { transform: "translate(-50%, 0) rotate(0deg)" },
  ];
  const bowlFrames = panFrames.map((frame) => ({
    transform: frame.transform.replace(/^translate\(-50%,\s*([^)]+)\)/, "translateY($1)"),
    offset: frame.offset,
  }));

  panWhiteText.animate(bowlFrames, {
    duration: 980,
    easing: "cubic-bezier(.2,.72,.26,1)",
  });
  panImage.animate(panFrames, {
    duration: 980,
    easing: "cubic-bezier(.2,.72,.26,1)",
  });
}

function tossContents() {
  if (!panWalls.length) setPanWalls();

  for (const item of [...fallingItems]) {
    if (item.type === "line") {
      scatterLine(item);
    } else if (item.landed) {
      tossWord(item);
    }
  }

  panClearedStack = true;
}

function tossPan() {
  playPanSound();
  shakePan();
  tossContents();
  releaseQueuedQuotes();
}

function releaseQueuedQuotes() {
  if (!panClearedStack || fallingItems.some((item) => item.type === "line")) return;

  nextStackTop = Infinity;
  waitingForPan = false;
  panClearedStack = false;
  const count = queuedQuotes;
  queuedQuotes = 0;
  for (let index = 0; index < count; index += 1) makeQuoteFall();
}

function bounceLine(item) {
  if (reducedMotion) return;
  item.anchor.animate(
    [
      { scale: "1 1" },
      { scale: "1.08 .82", offset: 0.32 },
      { scale: ".98 1.06", offset: 0.68 },
      { scale: "1 1" },
    ],
    { duration: 420, easing: "cubic-bezier(.2,.72,.26,1)" },
  );
}

function animate(timestamp) {
  const delta = lastFrameTime ? clamp(timestamp - lastFrameTime, 8, 32) : 1000 / 60;
  lastFrameTime = timestamp;
  Engine.update(engine, delta);

  for (const item of [...fallingItems]) {
    const { body } = item;

    if (body.position.y > window.innerHeight + 180 || body.position.x < -180 || body.position.x > window.innerWidth + 180) {
      World.remove(engine.world, body);
      item.anchor.remove();
      item.whiteLine.remove();
      fallingItems.splice(fallingItems.indexOf(item), 1);
      continue;
    }

    if (item.tossed) {
      Body.setVelocity(body, {
        x: body.velocity.x,
        y: body.velocity.y + 0.28 * delta / (1000 / 60),
      });
    }

    if (item.tossed && body.position.y > window.innerHeight * 0.72 && body.velocity.y >= 0 && Math.abs(body.velocity.y) < 0.65) {
      Body.setVelocity(body, { x: body.velocity.x * 0.55, y: 0 });
      Body.setAngularVelocity(body, body.angularVelocity * 0.4);
      Body.setStatic(body, true);
      item.landed = true;
      item.tossed = false;
    }

    if (!item.landed && !item.tossed && body.velocity.y > 0 && body.position.y >= item.targetY) {
      Body.setPosition(body, { x: item.targetX, y: item.targetY });
      Body.setAngle(body, 0);
      Body.setVelocity(body, { x: 0, y: 0 });
      Body.setAngularVelocity(body, 0);
      Body.setStatic(body, true);
      item.landed = true;
      bounceLine(item);
    }

    item.anchor.style.left = `${body.position.x}px`;
    item.anchor.style.top = `${body.position.y}px`;
    item.anchor.style.transform = `translate3d(-50%, -50%, 0) rotate(${body.angle}rad)`;
    item.whiteLine.style.left = item.anchor.style.left;
    item.whiteLine.style.top = item.anchor.style.top;
    item.whiteLine.style.transform = item.anchor.style.transform;
  }

  releaseQueuedQuotes();

  requestAnimationFrame(animate);
}

scene.addEventListener("click", (event) => {
  if (event.target.closest("a, #pan-trigger")) return;
  playGuzhengNote();
  makeQuoteFall();
});

panTrigger.addEventListener("click", (event) => {
  event.stopPropagation();
  tossPan();
});

window.addEventListener("resize", () => {
  if (panWalls.length) setPanWalls();
});

requestAnimationFrame(animate);
