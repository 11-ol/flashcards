import { Component, HostListener, computed, effect, inject, signal } from '@angular/core';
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
const STORAGE_KEY = 'flashcards.progress.v1';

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
    if (this.current()) this.flipped.update((f) => !f);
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
