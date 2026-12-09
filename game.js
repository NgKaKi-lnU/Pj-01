(() => {
  "use strict";

  const WIDTH = 960;
  const HEIGHT = 600;
  const GOAL = 4500;
  const canvas = document.getElementById("game-canvas");
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = false;
  const screen = document.getElementById("screen");
  const scoreElement = document.getElementById("score");
  const tierElement = document.getElementById("tier-name");
  const progressFill = document.getElementById("progress-fill");
  const progressScore = document.getElementById("progress-score");
  const progressTrack = document.querySelector(".progress-track");
  const edibleHint = document.getElementById("edible-hint");
  const startButton = document.getElementById("start-button");
  const pauseButton = document.getElementById("pause-button");
  const screenKicker = document.getElementById("screen-kicker");
  const screenTitle = document.getElementById("screen-title");
  const screenCopy = document.getElementById("screen-copy");
  const screenTip = document.getElementById("screen-tip");
  const joystick = document.getElementById("joystick");
  const joystickStick = document.getElementById("joystick-stick");

  const spriteDefinitions = {
    trex: { src: "assets/dinos/trex.png", facesLeft: true },
    lizard: { src: "assets/dinos/lizard.png", facesLeft: false },
    raptor: { src: "assets/dinos/microraptor.png", facesLeft: false },
    trike: { src: "assets/dinos/triceratops.png", facesLeft: true },
  };
  const spriteAssets = {};

  const preyTypes = [
    { kind: "lizard", tier: 1, points: 50, size: 31, speed: 36 },
    { kind: "raptor", tier: 2, points: 75, size: 43, speed: 49 },
    { kind: "trike", tier: 3, points: 100, size: 56, speed: 25 },
  ];
  const spawnWeightsByTier = [
    [0.7, 0.25, 0.05],
    [0.4, 0.35, 0.25],
    [1 / 3, 1 / 3, 1 / 3],
  ];

  const state = {
    mode: "ready",
    score: 0,
    player: { x: 420, y: 310, angle: 0, scale: 1 },
    prey: [],
    particles: [],
    mouseTarget: null,
    touchTarget: null,
    touchPointerId: null,
    joystick: { x: 0, y: 0, active: false, pointerId: null },
    lastFrame: 0,
    spawnClock: 0,
    worldTime: 0,
  };

  function currentTier() {
    if (state.score >= 2000) return 3;
    if (state.score >= 1000) return 2;
    return 1;
  }

  function tierName() {
    return ["", "HATCHLING", "GROWING", "APEX"][currentTier()];
  }

  function updateHud() {
    scoreElement.textContent = String(state.score).padStart(4, "0");
    tierElement.textContent = tierName();
    progressScore.textContent = String(state.score).padStart(4, "0");
    progressFill.style.width = `${Math.min(100, state.score / GOAL * 100)}%`;
    progressTrack.setAttribute("aria-valuenow", String(state.score));
    progressTrack.setAttribute("aria-valuetext", `${state.score} of ${GOAL} points`);
    edibleHint.textContent = currentTier() === 1
      ? "EDIBLE: LIZARD ONLY"
      : currentTier() === 2
        ? "EDIBLE: LIZARD + RAPTOR"
        : "EDIBLE: ALL DINOSAURS";
  }

  function updatePauseButton() {
    const paused = state.mode === "paused";
    pauseButton.disabled = state.mode !== "playing" && !paused;
    pauseButton.textContent = paused ? "Resume" : "Pause";
    pauseButton.setAttribute("aria-label", paused ? "Resume game" : "Pause game");
    pauseButton.setAttribute("aria-pressed", String(paused));
  }

  function updateControlHints() {
    const touchLayout = window.matchMedia("(max-width: 760px), (pointer: coarse)").matches;
    screenTip.textContent = touchLayout ? "Touch and drag anywhere in the game to steer" : "Move your mouse to steer";
    canvas.setAttribute("aria-label", touchLayout
      ? "Playfield. Touch and drag anywhere to guide the T-Rex."
      : "Playfield. Move your mouse to guide the T-Rex.");
  }

  function findOpaqueBounds(image) {
    const scanCanvas = document.createElement("canvas");
    scanCanvas.width = image.naturalWidth;
    scanCanvas.height = image.naturalHeight;
    const scanContext = scanCanvas.getContext("2d", { willReadFrequently: true });
    if (!scanContext) throw new Error("Unable to inspect dinosaur image transparency.");
    scanContext.drawImage(image, 0, 0);

    const pixels = scanContext.getImageData(0, 0, scanCanvas.width, scanCanvas.height).data;
    let left = scanCanvas.width;
    let top = scanCanvas.height;
    let right = -1;
    let bottom = -1;
    for (let offset = 3; offset < pixels.length; offset += 4) {
      if (pixels[offset] > 8) {
        const pixel = (offset - 3) / 4;
        const x = pixel % scanCanvas.width;
        const y = Math.floor(pixel / scanCanvas.width);
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }

    if (right < left || bottom < top) throw new Error("Dinosaur image contains no visible pixels.");
    return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  }

  function loadDinosaurSprites() {
    startButton.disabled = true;
    screenCopy.textContent = "Loading dinosaur art...";

    const loads = Object.entries(spriteDefinitions).map(([name, definition]) => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        try {
          spriteAssets[name] = {
            image,
            bounds: findOpaqueBounds(image),
            facesLeft: definition.facesLeft,
          };
          resolve();
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = () => reject(new Error(`Unable to load dinosaur image: ${definition.src}`));
      image.src = definition.src;
    }));

    Promise.all(loads).then(() => {
      startButton.disabled = false;
      screenCopy.textContent = "Eat lizards to grow. Watch out for anything bigger than you!";
    }).catch((error) => {
      screenKicker.textContent = "ART LOAD ERROR";
      screenTitle.textContent = "The dinosaurs are missing";
      screenCopy.textContent = "Unable to load the dinosaur art. Check the image files and reload.";
      screenTip.textContent = "The game is unavailable until the art loads";
      console.error("Dinosaur image loading failed.", error);
    });
  }

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function choosePreyType(tier, roll) {
    const weights = spawnWeightsByTier[tier - 1];
    if (roll < weights[0]) return preyTypes[0];
    if (roll < weights[0] + weights[1]) return preyTypes[1];
    return preyTypes[2];
  }

  function makePrey() {
    const type = choosePreyType(currentTier(), Math.random());
    const angle = randomBetween(0, Math.PI * 2);
    return {
      ...type,
      x: randomBetween(40, WIDTH - 40),
      y: randomBetween(45, HEIGHT - 45),
      angle,
      turnTimer: randomBetween(.4, 2.4),
      phase: randomBetween(0, Math.PI * 2),
    };
  }

  function resetGame() {
    clearMovementInput();
    state.score = 0;
    state.player = { x: WIDTH * .48, y: HEIGHT * .53, angle: 0, scale: 1 };
    state.prey = Array.from({ length: 28 }, makePrey);
    state.particles = [];
    state.mouseTarget = null;
    state.spawnClock = 0;
    state.mode = "playing";
    screen.classList.add("is-hidden");
    updateHud();
    updatePauseButton();
  }

  function setEndScreen(won) {
    clearMovementInput();
    state.mode = won ? "won" : "dead";
    screen.classList.remove("is-hidden");
    screenKicker.textContent = won ? "VALLEY CHAMPION" : "OOPS, BIGGER DINO";
    screenTitle.textContent = won ? "You did it!" : "That's a wrap!";
    screenCopy.textContent = won
      ? "The whole valley knows your name. You're one mighty T-Rex!"
      : `You munched your way to ${state.score} points. Try dodging the bigger dinos next time!`;
    startButton.textContent = won ? "Play again" : "Try again";
    screenTip.textContent = won ? "A very big, very dino-sized high five" : "The bigger dinos are best avoided";
    updateHud();
    updatePauseButton();
  }

  function pauseGame() {
    if (state.mode !== "playing") return;
    clearMovementInput();
    state.mode = "paused";
    screen.classList.remove("is-hidden");
    screenKicker.textContent = "GAME PAUSED";
    screenTitle.textContent = "Take a breather";
    screenCopy.textContent = "Your score and progress are safe.";
    startButton.textContent = "Resume game";
    screenTip.textContent = "Resume whenever you're ready";
    updatePauseButton();
  }

  function resumeGame() {
    if (state.mode !== "paused") return;
    state.mode = "playing";
    screen.classList.add("is-hidden");
    updatePauseButton();
  }

  function togglePause() {
    if (state.mode === "playing") pauseGame();
    else if (state.mode === "paused") resumeGame();
  }

  function worldPoint(event) {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / bounds.width * WIDTH,
      y: (event.clientY - bounds.top) / bounds.height * HEIGHT,
    };
  }

  function setJoystick(event) {
    const bounds = joystick.getBoundingClientRect();
    const centerX = bounds.left + bounds.width / 2;
    const centerY = bounds.top + bounds.height / 2;
    const maxDistance = bounds.width * .32;
    const dx = event.clientX - centerX;
    const dy = event.clientY - centerY;
    const distance = Math.hypot(dx, dy);
    const ratio = distance > maxDistance ? maxDistance / distance : 1;
    const knobX = dx * ratio;
    const knobY = dy * ratio;
    state.joystick.x = knobX / maxDistance;
    state.joystick.y = knobY / maxDistance;
    joystickStick.style.transform = `translate(calc(-50% + ${knobX}px), calc(-50% + ${knobY}px))`;
  }

  function releaseJoystick(event) {
    if (event && state.joystick.pointerId !== event.pointerId) return;
    state.joystick.active = false;
    state.joystick.pointerId = null;
    state.joystick.x = 0;
    state.joystick.y = 0;
    joystickStick.style.transform = "translate(-50%, -50%)";
  }

  function clearMovementInput() {
    state.mouseTarget = null;
    state.touchTarget = null;
    const touchPointerId = state.touchPointerId;
    state.touchPointerId = null;
    if (touchPointerId !== null && canvas.hasPointerCapture(touchPointerId)) {
      canvas.releasePointerCapture(touchPointerId);
    }

    const joystickPointerId = state.joystick.pointerId;
    releaseJoystick();
    if (joystickPointerId !== null && joystick.hasPointerCapture(joystickPointerId)) {
      joystick.releasePointerCapture(joystickPointerId);
    }
  }

  function movePlayer(delta) {
    const player = state.player;
    let directionX = 0;
    let directionY = 0;
    let hasDirection = false;

    if (state.joystick.active) {
      directionX = state.joystick.x;
      directionY = state.joystick.y;
      hasDirection = Math.hypot(directionX, directionY) > .08;
    } else if (state.touchTarget || state.mouseTarget) {
      const target = state.touchTarget || state.mouseTarget;
      directionX = target.x - player.x;
      directionY = target.y - player.y;
      hasDirection = Math.hypot(directionX, directionY) > 5;
    }

    if (hasDirection) {
      const length = Math.hypot(directionX, directionY);
      directionX /= length;
      directionY /= length;
      player.angle = Math.atan2(directionY, directionX);
      const speed = state.joystick.active ? 250 : 220;
      player.x += directionX * speed * delta;
      player.y += directionY * speed * delta;
    }
    player.x = Math.max(34, Math.min(WIDTH - 34, player.x));
    player.y = Math.max(37, Math.min(HEIGHT - 37, player.y));
    player.scale = 1 + Math.min(state.score / GOAL, 1) * .43;
  }

  function addParticles(x, y, color, count) {
    for (let i = 0; i < count; i += 1) {
      const angle = randomBetween(0, Math.PI * 2);
      const speed = randomBetween(28, 110);
      state.particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: randomBetween(.28, .65),
        maxLife: .65,
        color,
        size: randomBetween(2, 5),
      });
    }
  }

  function distanceBetween(first, second) {
    return Math.hypot(first.x - second.x, first.y - second.y);
  }

  function steerToward(prey, target, delta, fleeing) {
    const targetAngle = Math.atan2(target.y - prey.y, target.x - prey.x) + (fleeing ? Math.PI : 0);
    const angleDifference = Math.atan2(
      Math.sin(targetAngle - prey.angle),
      Math.cos(targetAngle - prey.angle),
    );
    prey.angle += angleDifference * Math.min(delta * (fleeing ? 12 : 2.7), 1);
  }

  function nearestThreat(prey, player, playerTier) {
    let target = null;
    let nearestDistance = 135;
    const playerIsThreat = prey.kind === "lizard" || playerTier > prey.tier;
    if (playerIsThreat) {
      const distance = distanceBetween(prey, player);
      if (distance < nearestDistance) {
        target = player;
        nearestDistance = distance;
      }
    }

    for (const other of state.prey) {
      if (other === prey) continue;
      const isThreat = prey.kind === "lizard"
        ? other.tier > prey.tier
        : prey.kind === "raptor" && other.kind === "trike";
      if (!isThreat) continue;

      const distance = distanceBetween(prey, other);
      if (distance < nearestDistance) {
        target = other;
        nearestDistance = distance;
      }
    }

    return target;
  }

  function resolvePreyPredation() {
    for (let i = state.prey.length - 1; i >= 0; i -= 1) {
      const prey = state.prey[i];
      const predator = state.prey.find((other) => (
        other !== prey
        && other.kind === "trike"
        && other.tier > prey.tier
        && distanceBetween(prey, other) < (prey.size + other.size) * .37
      ));
      if (!predator) continue;

      addParticles(prey.x, prey.y, prey.kind === "lizard" ? "#b7e278" : "#f29b72", 12);
      state.prey.splice(i, 1);
    }
  }

  function updatePrey(delta) {
    state.spawnClock += delta;
    if (state.prey.length < 28 && state.spawnClock > .7) {
      state.prey.push(makePrey());
      state.spawnClock = 0;
    }

    const player = state.player;
    const playerTier = currentTier();
    for (let i = state.prey.length - 1; i >= 0; i -= 1) {
      const prey = state.prey[i];
      prey.turnTimer -= delta;
      if (prey.turnTimer <= 0) {
        prey.angle += randomBetween(-1.25, 1.25);
        prey.turnTimer = randomBetween(.8, 2.5);
      }

      const threat = nearestThreat(prey, player, playerTier);
      if (threat) steerToward(prey, threat, delta, true);
      else if ((prey.kind === "raptor" || prey.kind === "trike") && playerTier < prey.tier) {
        steerToward(prey, player, delta, false);
      }

      prey.x += Math.cos(prey.angle) * prey.speed * delta;
      prey.y += Math.sin(prey.angle) * prey.speed * delta;
      if (prey.x < 22 || prey.x > WIDTH - 22) prey.angle = Math.PI - prey.angle;
      if (prey.y < 26 || prey.y > HEIGHT - 26) prey.angle = -prey.angle;
      prey.x = Math.max(22, Math.min(WIDTH - 22, prey.x));
      prey.y = Math.max(26, Math.min(HEIGHT - 26, prey.y));
    }

    resolvePreyPredation();

    for (let i = state.prey.length - 1; i >= 0; i -= 1) {
      const prey = state.prey[i];
      const collisionDistance = player.scale * 20 + prey.size * .37;
      if (distanceBetween(player, prey) < collisionDistance) {
        if (prey.tier <= currentTier()) {
          state.score += prey.points;
          addParticles(prey.x, prey.y, prey.kind === "lizard" ? "#b7e278" : prey.kind === "raptor" ? "#f29b72" : "#eadd83", 12);
          state.prey.splice(i, 1);
          updateHud();
          if (state.score >= GOAL) {
            setEndScreen(true);
            return;
          }
        } else {
          addParticles(player.x, player.y, "#edf2cd", 18);
          setEndScreen(false);
          return;
        }
      }
    }
  }

  function updateParticles(delta) {
    for (let i = state.particles.length - 1; i >= 0; i -= 1) {
      const particle = state.particles[i];
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      particle.life -= delta;
      if (particle.life <= 0) state.particles.splice(i, 1);
    }
  }

  function drawBackground() {
    const sky = context.createLinearGradient(0, 0, 0, HEIGHT);
    sky.addColorStop(0, "#c8e5ae");
    sky.addColorStop(.64, "#b0d79d");
    sky.addColorStop(1, "#83bc81");
    context.fillStyle = sky;
    context.fillRect(0, 0, WIDTH, HEIGHT);

    context.fillStyle = "rgba(244, 241, 185, .54)";
    context.beginPath();
    context.arc(794, 112, 42, 0, Math.PI * 2);
    context.fill();

    context.fillStyle = "#a3cf9c";
    context.beginPath();
    context.moveTo(0, 300);
    context.lineTo(112, 188);
    context.lineTo(202, 300);
    context.lineTo(326, 152);
    context.lineTo(461, 315);
    context.lineTo(598, 190);
    context.lineTo(759, 315);
    context.lineTo(882, 203);
    context.lineTo(960, 286);
    context.lineTo(960, 600);
    context.lineTo(0, 600);
    context.fill();

    context.fillStyle = "#8fc28c";
    context.beginPath();
    context.moveTo(0, 361);
    context.quadraticCurveTo(199, 300, 372, 380);
    context.quadraticCurveTo(585, 455, 764, 365);
    context.quadraticCurveTo(868, 320, 960, 375);
    context.lineTo(960, 600);
    context.lineTo(0, 600);
    context.fill();

    for (let i = 0; i < 85; i += 1) {
      const x = (i * 127 + 41) % WIDTH;
      const y = 357 + (i * 71 % 225);
      context.fillStyle = i % 3 === 0 ? "rgba(43, 105, 78, .13)" : "rgba(239, 237, 167, .22)";
      context.fillRect(x, y, i % 4 === 0 ? 4 : 2, i % 4 === 0 ? 4 : 2);
    }

    drawPlant(50, 498, 1.2);
    drawPlant(885, 445, .86);
    drawPlant(700, 555, 1.05);
    drawPlant(240, 557, .7);
  }

  function drawPlant(x, y, scale) {
    context.fillStyle = "#477a60";
    context.fillRect(x - 2 * scale, y - 25 * scale, 4 * scale, 27 * scale);
    context.fillRect(x - 11 * scale, y - 20 * scale, 10 * scale, 4 * scale);
    context.fillRect(x + 2 * scale, y - 14 * scale, 12 * scale, 4 * scale);
    context.fillRect(x - 15 * scale, y - 24 * scale, 5 * scale, 5 * scale);
    context.fillRect(x + 10 * scale, y - 18 * scale, 5 * scale, 5 * scale);
    context.fillStyle = "#8cbd70";
    context.fillRect(x - 12 * scale, y - 25 * scale, 6 * scale, 3 * scale);
    context.fillRect(x + 5 * scale, y - 17 * scale, 7 * scale, 3 * scale);
  }

  function drawSprite(name, x, y, width, angle, facingLeft) {
    const sprite = spriteAssets[name];
    const { bounds } = sprite;
    const height = width * bounds.height / bounds.width;
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    if (sprite.facesLeft !== facingLeft) context.scale(-1, 1);
    context.drawImage(
      sprite.image,
      bounds.x, bounds.y, bounds.width, bounds.height,
      -width / 2, -height / 2, width, height,
    );
    context.restore();
  }

  function drawGame() {
    drawBackground();
    for (const prey of state.prey) {
      const isFacingLeft = Math.cos(prey.angle) < 0;
      if (spriteAssets[prey.kind]) {
        drawSprite(prey.kind, prey.x, prey.y + Math.sin(state.worldTime * 4 + prey.phase) * 2, prey.size, 0, isFacingLeft);
      }
    }

    const player = state.player;
    if (state.mode !== "dead" && spriteAssets.trex) {
      drawSprite("trex", player.x, player.y + Math.sin(state.worldTime * 5) * 2, 70 * player.scale, player.angle * .14, Math.cos(player.angle) < 0);
    }
    for (const particle of state.particles) {
      context.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      context.fillStyle = particle.color;
      context.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    context.globalAlpha = 1;
  }

  function frame(timestamp) {
    const delta = Math.min((timestamp - (state.lastFrame || timestamp)) / 1000, .04);
    state.lastFrame = timestamp;
    if (state.mode !== "paused") state.worldTime += delta;
    if (state.mode === "playing") {
      movePlayer(delta);
      updatePrey(delta);
      updateParticles(delta);
    } else if (state.mode !== "paused" && state.particles.length) {
      updateParticles(delta);
    }
    drawGame();
    window.requestAnimationFrame(frame);
  }

  canvas.addEventListener("pointermove", (event) => {
    if (state.mode !== "playing") return;
    if (event.pointerType === "mouse") state.mouseTarget = worldPoint(event);
    else if (event.pointerType === "touch" && event.pointerId === state.touchPointerId) {
      state.touchTarget = worldPoint(event);
    }
  });

  canvas.addEventListener("pointerdown", (event) => {
    if (state.mode !== "playing") return;
    if (event.pointerType === "mouse") {
      state.mouseTarget = worldPoint(event);
    } else if (event.pointerType === "touch" && state.touchPointerId === null) {
      event.preventDefault();
      state.touchPointerId = event.pointerId;
      state.touchTarget = worldPoint(event);
      state.mouseTarget = null;
      canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.pointerId === state.touchPointerId) {
      state.touchPointerId = null;
      state.touchTarget = null;
    }
  });
  canvas.addEventListener("pointercancel", (event) => {
    if (event.pointerId === state.touchPointerId) {
      state.touchPointerId = null;
      state.touchTarget = null;
    }
  });
  canvas.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === state.touchPointerId) {
      state.touchPointerId = null;
      state.touchTarget = null;
    }
  });

  joystick.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    state.joystick.active = true;
    state.joystick.pointerId = event.pointerId;
    joystick.setPointerCapture(event.pointerId);
    setJoystick(event);
  });
  joystick.addEventListener("pointermove", (event) => {
    if (state.joystick.active && state.joystick.pointerId === event.pointerId) setJoystick(event);
  });
  joystick.addEventListener("pointerup", releaseJoystick);
  joystick.addEventListener("pointercancel", releaseJoystick);
  joystick.addEventListener("lostpointercapture", releaseJoystick);

  startButton.addEventListener("click", () => {
    if (state.mode === "paused") resumeGame();
    else resetGame();
  });
  pauseButton.addEventListener("click", togglePause);
  window.addEventListener("resize", updateControlHints);
  updateControlHints();
  updateHud();
  updatePauseButton();
  loadDinosaurSprites();
  window.requestAnimationFrame(frame);
})();
