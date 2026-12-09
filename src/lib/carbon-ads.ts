// Carbon Ads: one ad per page view.
//
// A page can render more than one <CarbonAd /> slot (a sidebar slot on desktop
// and an inline one on mobile, for example). Only the slot that is rendered
// gets the ad, and the ad follows the layout when a breakpoint hides its slot.
// It loads again after every ClientRouter navigation, and the slots collapse
// when an ad blocker stops carbon.js or there is no ad to show.

const CARBON_SRC =
  "https://cdn.carbonads.com/carbon.js?serve=CWBIC2QE&placement=canirunai&format=cover";
// carbon.js finds itself by this id and inserts the ad right after it.
const SCRIPT_ID = "_carbonads_js";
const SLOT_SELECTOR = "[data-carbon-slot]";
const MOUNT_SELECTOR = "[data-carbon-mount]";
const AD_SELECTOR = `${MOUNT_SELECTOR} > [id^="carbonads"]`;
const NO_FILL_TIMEOUT_MS = 5000;

type SlotState = "loading" | "ready" | "empty";

declare global {
  interface Window {
    __carbonAdsInit?: boolean;
    _carbonads?: { cleanupObservers?: () => void };
  }
}

// carbon.js failed to load (an ad blocker, almost always): skip it on the next
// pages of this visit instead of reserving space for an ad that never comes.
let blocked = false;
let slots: HTMLElement[] = [];
let resizeObserver: ResizeObserver | undefined;
let adObserver: MutationObserver | undefined;
let noFillTimer: number | undefined;
let frame = 0;

const isRendered = (el: Element) => el.getClientRects().length > 0;

function setState(state: SlotState, targets: HTMLElement[] = slots) {
  for (const slot of targets) slot.dataset.state = state;
}

function mount(slot: HTMLElement) {
  if (blocked) return setState("empty");

  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.async = true;
  script.src = CARBON_SRC;
  script.addEventListener("error", () => {
    blocked = true;
    setState("empty");
  });
  script.addEventListener("load", () => {
    window.clearTimeout(noFillTimer);
    noFillTimer = window.setTimeout(() => {
      const ad = document.querySelector<HTMLElement>(AD_SELECTOR);
      if (!ad || ad.offsetHeight === 0) setState("empty");
    }, NO_FILL_TIMEOUT_MS);
  });

  setState("loading");
  slot.querySelector(MOUNT_SELECTOR)?.append(script);
}

function sync() {
  frame = 0;
  const target = slots.find(isRendered);
  if (!target) return;

  const script = document.getElementById(SCRIPT_ID);
  if (!script) return mount(target);

  const host = script.closest<HTMLElement>(SLOT_SELECTOR);
  const from = host?.querySelector(MOUNT_SELECTOR);
  const to = target.querySelector(MOUNT_SELECTOR);
  if (host !== target && from && to) to.append(...from.childNodes);
}

function scheduleSync() {
  if (!frame) frame = requestAnimationFrame(sync);
}

function onAdMutation() {
  const ads = document.querySelectorAll(AD_SELECTOR);
  // Carbon's refresh button removes the ad before inserting the next one:
  // reserve the space again meanwhile.
  if (ads.length === 0) {
    if (slots.some((slot) => slot.dataset.state === "ready")) setState("loading");
    return;
  }
  // A late response from the previous page can land here too: keep the newest.
  for (let i = 0; i < ads.length - 1; i++) ads[i].remove();
  window.clearTimeout(noFillTimer);
  setState("ready");
}

function teardown() {
  resizeObserver?.disconnect();
  adObserver?.disconnect();
  window.clearTimeout(noFillTimer);
  cancelAnimationFrame(frame);
  frame = 0;
  slots = [];
  window._carbonads?.cleanupObservers?.();
}

function setup() {
  const found = [...document.querySelectorAll<HTMLElement>(SLOT_SELECTOR)];
  if (found.length > 0 && found.every((slot) => slots.includes(slot))) {
    return scheduleSync();
  }

  teardown();
  slots = found;
  if (slots.length === 0) return;

  // Fires when a slot shows up or disappears (breakpoints, toggled panels).
  resizeObserver = new ResizeObserver(scheduleSync);
  adObserver = new MutationObserver(onAdMutation);
  for (const slot of slots) {
    resizeObserver.observe(slot);
    const mountEl = slot.querySelector(MOUNT_SELECTOR);
    if (mountEl) adObserver.observe(mountEl, { childList: true });
  }
  sync();
}

export function initCarbonAds() {
  if (window.__carbonAdsInit) return;
  window.__carbonAdsInit = true;

  document.addEventListener("astro:before-swap", teardown);
  // Runs before the new page paints: collapse its slots right away if blocked.
  document.addEventListener("astro:after-swap", () => {
    if (!blocked) return;
    setState("empty", [...document.querySelectorAll<HTMLElement>(SLOT_SELECTOR)]);
  });
  document.addEventListener("astro:page-load", setup);
  setup();
}
