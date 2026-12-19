import { Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';

interface FlashCard {
  id: string;
  question: string;
  category: string;
  type: string;
  level: string;
  status: 'Unanswered' | 'Answered' | 'Verified';
  answer: string;
  sources: string[];
  submittedBy: string;
}

type Mark = 'known' | 'review';
/** How a visitor moves through cards: the buttons on the bar, or swiping a flipped card. */
export type NavMode = 'buttons' | 'swipe';
/** How far (px) a flipped card must be dragged sideways to count as a swipe. */
export const SWIPE_DISTANCE = 80;
const STORAGE_KEY = 'flashcards.progress.v1';
const SPEECH_KEY = 'flashcards.speech.v1';
const SPEECH_RATES = [0.75, 1, 1.25, 1.5];
const NAV_MODE_KEY = 'flashcards.navmode.v1';
const SWIPE_NUDGE_KEY = 'flashcards.swipenudge.v1';

interface SpeechSettings {
  auto: boolean;
  rate: number;
}

/** True on phone-sized screens, where the filters start folded away so the card comes first. */
function isNarrowScreen(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 640px)').matches
  );
}

/** True when the device has a touch screen, so swiping is possible. A mouse-only PC gets buttons only. */
export function hasTouch(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: coarse)').matches;
  const touchPoints = typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
  return coarse || touchPoints;
}

/** True on phones and tablets, where touch is the main way in. Touch-screen laptops still count as PCs. */
export function isMobile(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none) and (pointer: coarse)').matches
  );
}

/** Small deterministic PRNG so a shuffle stays stable while you study. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

@Component({
  selector: 'app-study',
  styleUrl: './study.css',
  templateUrl: './study.html',
})
export class Study {
  private readonly http = inject(HttpClient);

  protected readonly cards = signal<FlashCard[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);

  protected readonly category = signal('');
  protected readonly type = signal('');
  protected readonly status = signal('');
  protected readonly hideKnown = signal(false);
  protected readonly shuffled = signal(false);
  protected readonly seed = signal(1);

  protected readonly index = signal(0);
  protected readonly flipped = signal(false);
  protected readonly progress = signal<Record<string, Mark>>(this.loadProgress());

  // Read aloud uses the browser's built-in speech, so no text leaves the device.
  protected readonly speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';
  protected readonly speechRates = SPEECH_RATES;
  protected readonly speaking = signal(false);
  protected readonly autoRead = signal(this.loadSpeech().auto);
  protected readonly speechRate = signal(this.loadSpeech().rate);

  // Phones start in swipe mode and PCs in button mode. Swipe mode is offered only on touch screens,
  // and a visitor's own choice is kept on this device.
  protected readonly touchCapable = signal(hasTouch());
  private readonly savedNavMode = signal<NavMode>(this.loadNavMode(isMobile()));
  protected readonly navMode = computed<NavMode>(() =>
    this.savedNavMode() === 'swipe' && this.touchCapable() ? 'swipe' : 'buttons',
  );

  // A one-time nudge that cards can be swiped, shown in swipe mode until the first swipe or until dismissed.
  private readonly swipeNudgeSeen = signal(this.loadNudgeSeen());
  protected readonly showSwipeNudge = computed(() => this.navMode() === 'swipe' && !this.swipeNudgeSeen());

  // Filters start open on wide screens and folded on phones; the visitor can toggle either way.
  protected readonly filtersOpenAtStart = !isNarrowScreen();
  protected readonly activeFilterCount = computed(
    () =>
      [this.category(), this.type(), this.status()].filter((v) => v !== '').length +
      (this.shuffled() ? 1 : 0) +
      (this.hideKnown() ? 1 : 0),
  );

  protected readonly categories = computed(() => this.distinct(this.cards().map((c) => c.category)));
  protected readonly types = computed(() => this.distinct(this.cards().map((c) => c.type)));

  protected readonly deck = computed(() => {
    const p = this.progress();
    let list = this.cards().filter(
      (c) =>
        (!this.category() || c.category === this.category()) &&
        (!this.type() || c.type === this.type()) &&
        (!this.status() || c.status === this.status()) &&
        (!this.hideKnown() || p[c.id] !== 'known'),
    );
    if (this.shuffled()) {
      const rand = mulberry32(this.seed());
      list = [...list];
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    }
    return list;
  });

  protected readonly current = computed(() => this.deck()[this.index()] ?? null);
  protected readonly currentMark = computed(() => {
    const c = this.current();
    return c ? this.progress()[c.id] : undefined;
  });

  protected readonly knownCount = computed(
    () => this.cards().filter((c) => this.progress()[c.id] === 'known').length,
  );
  protected readonly reviewCount = computed(
    () => this.cards().filter((c) => this.progress()[c.id] === 'review').length,
  );

  /** Share of all cards marked "Got it", 0 to 100, for the progress ring. */
  protected readonly knownPercent = computed(() => {
    const total = this.cards().length;
    return total ? Math.round((this.knownCount() / total) * 100) : 0;
  });

  // Swipe a flipped card: right for "Got it", left for "Review again".
  protected readonly dragX = signal(0);
  private dragStartX: number | null = null;
  private dragged = false;

  constructor() {
    this.http.get<FlashCard[]>('/api/questions').subscribe({
      next: (data) => {
        this.cards.set(data);
        this.loading.set(false);
      },
      error: () => {
        this.loadError.set('Could not load the questions. Is the API running?');
        this.loading.set(false);
      },
    });

    // Keep the position valid when filters shrink the deck.
    effect(() => {
      const len = this.deck().length;
      if (this.index() > Math.max(0, len - 1)) this.index.set(Math.max(0, len - 1));
    });

    // Moving to another card, or flipping, stops whatever is being read. With auto-read on, the new side is read.
    effect(() => {
      const card = this.current();
      const flipped = this.flipped();
      const auto = this.autoRead();
      untracked(() => {
        this.stopSpeaking();
        if (auto && card) this.speak(this.speechText(card, flipped));
      });
    });

    effect(() => {
      const settings: SpeechSettings = { auto: this.autoRead(), rate: this.speechRate() };
      try {
        localStorage.setItem(SPEECH_KEY, JSON.stringify(settings));
      } catch {
        /* storage unavailable; the setting just won't persist */
      }
    });

    effect(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.progress()));
      } catch {
        /* storage unavailable (private mode); progress just won't persist */
      }
    });
  }

  private distinct(values: string[]): string[] {
    return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }

  private loadProgress(): Record<string, Mark> {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    } catch {
      return {};
    }
  }

  private loadNavMode(mobile: boolean): NavMode {
    const fallback: NavMode = mobile ? 'swipe' : 'buttons';
    try {
      const saved = localStorage.getItem(NAV_MODE_KEY);
      return saved === 'swipe' || saved === 'buttons' ? saved : fallback;
    } catch {
      return fallback;
    }
  }

  private loadNudgeSeen(): boolean {
    try {
      return localStorage.getItem(SWIPE_NUDGE_KEY) === 'seen';
    } catch {
      return false;
    }
  }

  /** Hides the swipe nudge for good on this device. */
  protected dismissSwipeNudge() {
    this.swipeNudgeSeen.set(true);
    try {
      localStorage.setItem(SWIPE_NUDGE_KEY, 'seen');
    } catch {
      /* storage unavailable; the nudge may show again next visit */
    }
  }

  /** Switches between button mode and swipe mode. Swipe mode is only possible on a touch screen. */
  protected toggleNavMode() {
    let chosen: NavMode;
    if (this.navMode() === 'swipe') chosen = 'buttons';
    else if (this.touchCapable()) chosen = 'swipe';
    else return;
    this.savedNavMode.set(chosen);
    try {
      localStorage.setItem(NAV_MODE_KEY, chosen);
    } catch {
      /* storage unavailable; the choice just won't persist */
    }
    this.dragStartX = null;
    this.dragged = false;
    this.dragX.set(0);
  }

  private loadSpeech(): SpeechSettings {
    try {
      const saved = JSON.parse(localStorage.getItem(SPEECH_KEY) ?? '{}');
      return {
        auto: saved.auto === true,
        rate: SPEECH_RATES.includes(saved.rate) ? saved.rate : 1,
      };
    } catch {
      return { auto: false, rate: 1 };
    }
  }

  /** What is read for the side of the card that is showing. */
  private speechText(card: FlashCard, flipped: boolean): string {
    if (!flipped) return card.question;
    return card.answer ? `Answer. ${card.answer}` : 'There is no answer for this card yet.';
  }

  private speak(text: string) {
    if (!this.speechSupported || !text) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = this.speechRate();
    utterance.onend = () => this.speaking.set(false);
    utterance.onerror = () => this.speaking.set(false);
    this.speaking.set(true);
    window.speechSynthesis.speak(utterance);
  }

  protected stopSpeaking() {
    if (!this.speechSupported) return;
    window.speechSynthesis.cancel();
    this.speaking.set(false);
  }

  protected readAloud() {
    const card = this.current();
    if (!card) return;
    this.stopSpeaking();
    this.speak(this.speechText(card, this.flipped()));
  }

  protected toggleAutoRead(event: Event) {
    this.autoRead.set((event.target as HTMLInputElement).checked);
  }

  protected setSpeechRate(event: Event) {
    const rate = Number((event.target as HTMLSelectElement).value);
    if (SPEECH_RATES.includes(rate)) this.speechRate.set(rate);
  }

  protected setFilter(target: { set(v: string): void }, event: Event) {
    target.set((event.target as HTMLSelectElement).value);
    this.index.set(0);
    this.flipped.set(false);
  }

  protected toggleHideKnown(event: Event) {
    this.hideKnown.set((event.target as HTMLInputElement).checked);
    this.index.set(0);
    this.flipped.set(false);
  }

  protected toggleShuffle(event: Event) {
    this.shuffled.set((event.target as HTMLInputElement).checked);
    this.index.set(0);
    this.flipped.set(false);
  }

  protected reshuffle() {
    this.seed.update((s) => s + 1);
    this.shuffled.set(true);
    this.index.set(0);
    this.flipped.set(false);
  }

  protected flip() {
    // A drag that ends on the card also fires a click; don't let it flip the card.
    if (this.dragged) {
      this.dragged = false;
      return;
    }
    if (this.current()) this.flipped.update((f) => !f);
  }

  protected dragStart(e: { clientX: number; pointerId?: number; currentTarget?: EventTarget | null }) {
    // In button mode the card only flips; dragging does nothing.
    if (this.navMode() !== 'swipe') return;
    // Keep receiving moves even if the finger slides off the card.
    if (e.pointerId !== undefined) {
      (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
    }
    this.dragStartX = e.clientX;
    this.dragged = false;
  }

  protected dragMove(e: { clientX: number }) {
    if (this.dragStartX === null) return;
    const dx = e.clientX - this.dragStartX;
    if (Math.abs(dx) > 8) this.dragged = true;
    // Only an answered (flipped) card can be swiped away; a question card just wobbles.
    this.dragX.set(this.flipped() ? dx : Math.max(-24, Math.min(24, dx / 4)));
  }

  protected dragEnd() {
    if (this.dragStartX === null) return;
    const dx = this.dragX();
    this.dragStartX = null;
    this.dragX.set(0);
    if (!this.flipped()) return;
    if (Math.abs(dx) >= SWIPE_DISTANCE && this.showSwipeNudge()) this.dismissSwipeNudge();
    if (dx >= SWIPE_DISTANCE) this.mark('known');
    else if (dx <= -SWIPE_DISTANCE) this.mark('review');
  }

  /** Inline transform for the card while it is being dragged. */
  protected cardTransform(): string | null {
    const dx = this.dragX();
    return dx ? `translateX(${dx}px) rotate(${dx / 30}deg)` : null;
  }

  protected next() {
    const len = this.deck().length;
    if (len === 0) return;
    this.index.set((this.index() + 1) % len);
    this.flipped.set(false);
  }

  protected prev() {
    const len = this.deck().length;
    if (len === 0) return;
    this.index.set((this.index() - 1 + len) % len);
    this.flipped.set(false);
  }

  protected mark(mark: Mark) {
    const c = this.current();
    if (!c) return;
    const wasKnownFiltered = this.hideKnown() && mark === 'known';
    this.progress.update((p) => ({ ...p, [c.id]: mark }));
    this.flipped.set(false);
    // When known cards are hidden, marking removes this card, so the next one slides into this slot.
    if (!wasKnownFiltered) this.next();
  }

  protected resetProgress() {
    this.progress.set({});
  }

  protected answerLabel(card: FlashCard): string {
    return card.type === 'Behavioral' || card.type === 'Situational'
      ? 'What a strong answer looks like'
      : 'Answer';
  }

  protected hostOf(url: string): string {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  }

  @HostListener('document:keydown', ['$event'])
  protected onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    if (t && ['SELECT', 'INPUT', 'TEXTAREA'].includes(t.tagName)) return;
    if (e.key === 'ArrowRight') this.next();
    else if (e.key === 'ArrowLeft') this.prev();
  }
}
