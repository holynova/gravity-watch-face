import { VISIBLE_THEME_LIST } from './themes/types';

const strip = document.querySelector<HTMLElement>('#strip')!;
const prev = document.querySelector<HTMLButtonElement>('#prev')!;
const next = document.querySelector<HTMLButtonElement>('#next')!;
const video = document.querySelector<HTMLVideoElement>('#demo')!;
const toggle = document.querySelector<HTMLButtonElement>('#toggle')!;
const dialog = document.querySelector('dialog')!;
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

for (const theme of VISIBLE_THEME_LIST) {
  const item = document.createElement('a');
  item.href = '/?theme=' + theme.id;
  const image = new Image(408, 861);
  image.src = '/android/scenes/' + theme.id + '.webp';
  image.alt = '';
  image.loading = 'lazy';
  const label = document.createElement('span');
  label.textContent = theme.labelZh;
  label.dataset.en = theme.labelEn;
  item.append(image, label);
  strip.append(item);
}

function updateArrows() {
  prev.disabled = strip.scrollLeft <= 1;
  next.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
}
function advance(direction: number) {
  const first = strip.querySelector('a')!;
  const width = first.nextElementSibling!.getBoundingClientRect().left - first.getBoundingClientRect().left;
  const count = Math.max(1, Math.floor((strip.clientWidth + 1) / width));
  strip.scrollBy({ left: direction * width * count, behavior: reduced.matches ? 'instant' : 'smooth' });
}
prev.onclick = () => advance(-1);
next.onclick = () => advance(1);
strip.addEventListener('scroll', updateArrows, { passive: true });
new ResizeObserver(updateArrows).observe(strip);

document.querySelector<HTMLButtonElement>('#scan')!.onclick = () => dialog.showModal();
dialog.onclick = event => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
};

// Keep the poster when the demo is out of view, motion is reduced, or data saving is on.
const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
let playing = !reduced.matches && !saveData;
let visible = false;
let english = false;
function describePlayback() {
  const play = english ? 'Play demo' : '播放演示';
  const pause = english ? 'Pause demo' : '暂停演示';
  toggle.setAttribute('aria-label', video.paused ? play : pause);
  toggle.querySelector('use')!.setAttribute('href', video.paused ? '#play' : '#pause');
}
function syncVideo() {
  if (playing && visible && !document.hidden) {
    if (!video.src) video.src = video.dataset.src!;
    video.play().catch(describePlayback);
  } else {
    video.pause();
  }
}
toggle.hidden = false;
toggle.onclick = () => { playing = video.paused; syncVideo(); };
video.addEventListener('play', describePlayback);
video.addEventListener('pause', describePlayback);
video.addEventListener('error', () => { toggle.hidden = true; });
document.addEventListener('visibilitychange', syncVideo);
reduced.addEventListener('change', () => { playing = !reduced.matches && !saveData; syncVideo(); });
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  syncVideo();
}).observe(video);

const titleZh = document.title;
const language = document.querySelector<HTMLButtonElement>('#lang')!;
function translate(en: boolean) {
  english = en;
  document.documentElement.lang = en ? 'en' : 'zh-CN';
  document.title = en ? 'Gravity Watch for Android · Gravity in your pocket' : titleZh;
  language.setAttribute('aria-label', en ? '切换到中文' : 'Switch to English');
  document.querySelectorAll<HTMLElement>('[data-en]').forEach(el => {
    el.dataset.zh ??= el.textContent!;
    el.textContent = en ? el.dataset.en! : el.dataset.zh;
  });
  document.querySelectorAll<HTMLElement>('[data-label], [data-alt]').forEach(el => {
    const key = el.dataset.label ? 'aria-label' : 'alt';
    el.dataset.original ??= el.getAttribute(key)!;
    el.setAttribute(key, en ? (el.dataset.label ?? el.dataset.alt!) : el.dataset.original);
  });
  describePlayback();
}
translate(new URLSearchParams(location.search).get('lang') === 'en');
language.onclick = () => {
  translate(!english);
  const url = new URL(location.href);
  if (english) url.searchParams.set('lang', 'en');
  else url.searchParams.delete('lang');
  history.replaceState(null, '', url);
};
