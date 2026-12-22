const PLACE = [100.5625, 13.8135];
const STEP = 0.8;
const stage = document.querySelector('.stage');
const slices = [...stage.querySelectorAll('.slices li')];
const holder = stage.querySelector('.map');
const frame = holder.querySelector('iframe');
let map;
let current = 0;

const calm = matchMedia('(prefers-reduced-motion: reduce)');

function goLive() {
  if (!map || current === 0) return;
  const slice = slices[current - 1];
  map.jumpTo({ center: PLACE, zoom: Number(slice.dataset.zoom) });
  map.once('idle', () => { if (slice === slices[current - 1]) slice.classList.add('live'); });
  map.triggerRepaint();
}

function show(step) {
  if (step === current) return;
  const closer = step > current;
  current = step;
  stage.classList.toggle('open', step > 0);
  slices.forEach((slice, index) => {
    const on = index === step - 1;
    slice.classList.toggle('on', on);
    slice.classList.remove('live', 'moved');
    const link = slice.querySelector('.pic');
    if (on) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
  });
  if (step === 0) return;
  holder.style.setProperty('--at', step - 1);
  if (!calm.matches) {
    slices[step - 1].querySelector('.shot').animate([{ scale: closer ? 0.85 : 1.15 }, { scale: 1 }], { duration: 600, easing: 'cubic-bezier(.2, .75, .2, 1)' });
  }
  goLive();
}

const readScroll = () => show(Math.min(slices.length, Math.max(0, Math.round(scrollY / (innerHeight * STEP)))));

function connect(live) {
  map = live;
  goLive();
  map.on('dragstart', () => slices[current - 1]?.classList.add('moved'));
}

addEventListener('scroll', readScroll, { passive: true });
addEventListener('resize', readScroll);
readScroll();

addEventListener('load', () => {
  frame.src = frame.dataset.src;
  const waiting = setInterval(() => {
    const { __map, __mapReady } = frame.contentWindow ?? {};
    if (!__map || !__mapReady) return;
    clearInterval(waiting);
    connect(__map);
  }, 150);
});

for (const link of document.querySelectorAll('.lang a')) {
  link.addEventListener('click', () => { link.hash = current ? slices[current - 1].querySelector('.pic').hash : ''; });
}

for (const button of document.querySelectorAll('.cmd button')) {
  const label = button.textContent;
  button.addEventListener('click', async () => {
    const code = button.previousElementSibling;
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = button.dataset.done;
    } catch {
      getSelection().selectAllChildren(code);
    }
    setTimeout(() => { button.textContent = label; }, 1600);
  });
}
