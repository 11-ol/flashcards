import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Study, hasTouch, isMobile } from './study';

const CARDS = [
  { id: 'q1', question: 'What is DNS?', category: 'Web', type: 'Technical', level: 'Any', status: 'Verified', answer: 'Names to IPs.', sources: ['https://www.example.com/dns'], submittedBy: '' },
  { id: 'q2', question: 'Tell me about a conflict.', category: 'Teamwork', type: 'Behavioral', level: 'Any', status: 'Unanswered', answer: '', sources: [], submittedBy: '' },
  { id: 'q3', question: 'What is a JWT?', category: 'Security', type: 'Technical', level: 'Mid', status: 'Answered', answer: 'A signed token.', sources: [], submittedBy: 'Sam' },
];

describe('Study', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function load(cards: unknown[] = CARDS) {
    const fixture = TestBed.createComponent(Study);
    fixture.detectChanges();
    http.expectOne('/api/questions').flush(cards);
    fixture.detectChanges();
    return { fixture, study: fixture.componentInstance as any, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the brand and loads the questions from the API', () => {
    const { el } = load();
    expect(el.querySelector('h1')?.textContent).toContain('11-OL Study Cards');
    expect(el.textContent).toContain('Card 1 of 3');
    expect(el.textContent).toContain('What is DNS?');
  });

  it('shows a friendly message when the API is down', () => {
    const fixture = TestBed.createComponent(Study);
    fixture.detectChanges();
    http.expectOne('/api/questions').flush('nope', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Could not load the questions');
  });

  it('flips a card and flips it back', () => {
    const { study } = load();
    expect(study.flipped()).toBe(false);
    study.flip();
    expect(study.flipped()).toBe(true);
    study.flip();
    expect(study.flipped()).toBe(false);
  });

  it('moves forward and wraps around at the end of the deck', () => {
    const { study } = load();
    study.next(); study.next();
    expect(study.current().id).toBe('q3');
    study.next();
    expect(study.current().id).toBe('q1');
    study.prev();
    expect(study.current().id).toBe('q3');
  });

  it('lists the categories and types for the filters, sorted', () => {
    const { study } = load();
    expect(study.categories()).toEqual(['Security', 'Teamwork', 'Web']);
    expect(study.types()).toEqual(['Behavioral', 'Technical']);
  });

  it('filters by category, type and answer status together', () => {
    const { study } = load();
    study.type.set('Technical');
    expect(study.deck().map((c: any) => c.id)).toEqual(['q1', 'q3']);
    study.status.set('Verified');
    expect(study.deck().map((c: any) => c.id)).toEqual(['q1']);
    study.category.set('Security');
    expect(study.deck()).toEqual([]);
    expect(study.current()).toBeNull();
  });

  it('keeps the position valid when a filter shrinks the deck', () => {
    const { fixture, study } = load();
    study.next(); study.next(); // on q3
    study.category.set('Web');
    fixture.detectChanges();
    expect(study.index()).toBe(0);
    expect(study.current().id).toBe('q1');
  });

  it('marks a card, advances, and saves progress', () => {
    const { fixture, study } = load();
    study.mark('known');
    fixture.detectChanges();
    expect(study.current().id).toBe('q2');
    expect(study.knownCount()).toBe(1);
    expect(JSON.parse(localStorage.getItem('flashcards.progress.v1')!)).toEqual({ q1: 'known' });
  });

  it('restores saved progress on load', () => {
    localStorage.setItem('flashcards.progress.v1', JSON.stringify({ q2: 'review' }));
    const { study } = load();
    expect(study.reviewCount()).toBe(1);
  });

  it('survives corrupted saved progress', () => {
    localStorage.setItem('flashcards.progress.v1', '{not json');
    const { study } = load();
    expect(study.progress()).toEqual({});
  });

  it('can hide cards already known, and reset progress', () => {
    const { fixture, study } = load();
    study.mark('known');
    study.hideKnown.set(true);
    fixture.detectChanges();
    expect(study.deck().map((c: any) => c.id)).toEqual(['q2', 'q3']);
    study.resetProgress();
    expect(study.deck().length).toBe(3);
  });

  it('shuffles deterministically for a given seed and keeps every card', () => {
    const { study } = load();
    study.shuffled.set(true);
    const first = study.deck().map((c: any) => c.id);
    expect([...first].sort()).toEqual(['q1', 'q2', 'q3']);
    expect(study.deck().map((c: any) => c.id)).toEqual(first);
  });

  it('labels behavioral answers differently from technical ones', () => {
    const { study } = load();
    expect(study.answerLabel(CARDS[0])).toBe('Answer');
    expect(study.answerLabel(CARDS[1])).toBe('What a strong answer looks like');
  });

  it('shows just the host name for sources', () => {
    const { study } = load();
    expect(study.hostOf('https://www.example.com/dns')).toBe('example.com');
    expect(study.hostOf('not a url')).toBe('not a url');
  });

  it('arrow keys move between cards, but not while typing in a form field', () => {
    const { study } = load();
    study.onKey({ key: 'ArrowRight', target: document.body } as unknown as KeyboardEvent);
    expect(study.current().id).toBe('q2');
    study.onKey({ key: 'ArrowRight', target: document.createElement('select') } as unknown as KeyboardEvent);
    expect(study.current().id).toBe('q2');
    study.onKey({ key: 'ArrowLeft', target: document.body } as unknown as KeyboardEvent);
    expect(study.current().id).toBe('q1');
  });
  describe('read aloud', () => {
    let speak: ReturnType<typeof vi.fn>;
    let cancel: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      speak = vi.fn();
      cancel = vi.fn();
      vi.stubGlobal('speechSynthesis', { speak, cancel });
      vi.stubGlobal(
        'SpeechSynthesisUtterance',
        class {
          rate = 1;
          onend: (() => void) | null = null;
          onerror: (() => void) | null = null;
          constructor(public text: string) {}
        },
      );
    });

    afterEach(() => vi.unstubAllGlobals());

    it('reads the question when the question side is showing', () => {
      const { study } = load();
      speak.mockClear();
      study.readAloud();
      expect(speak).toHaveBeenCalledTimes(1);
      expect(speak.mock.calls[0][0].text).toBe('What is DNS?');
    });

    it('reads the answer once the card is flipped', () => {
      const { study } = load();
      study.flip();
      speak.mockClear();
      study.readAloud();
      expect(speak.mock.calls[0][0].text).toBe('Answer. Names to IPs.');
    });

    it('says so when a card has no answer yet', () => {
      const { study } = load();
      study.next();
      study.flip();
      speak.mockClear();
      study.readAloud();
      expect(speak.mock.calls[0][0].text).toBe('There is no answer for this card yet.');
    });

    it('stops speaking when you move to another card', () => {
      const { fixture, study } = load();
      cancel.mockClear();
      study.next();
      fixture.detectChanges();
      expect(cancel).toHaveBeenCalled();
    });

    it('reads each new card by itself only when auto-read is on, and remembers the setting', () => {
      const { fixture, study } = load();
      speak.mockClear();
      study.next();
      fixture.detectChanges();
      expect(speak).not.toHaveBeenCalled();

      study.toggleAutoRead({ target: { checked: true } } as unknown as Event);
      fixture.detectChanges();
      speak.mockClear();
      study.next();
      fixture.detectChanges();
      expect(speak.mock.calls[0][0].text).toBe('What is a JWT?');
      expect(JSON.parse(localStorage.getItem('flashcards.speech.v1')!).auto).toBe(true);
    });

    it('applies the chosen speed and ignores speeds that are not offered', () => {
      const { study } = load();
      study.setSpeechRate({ target: { value: '1.5' } } as unknown as Event);
      study.setSpeechRate({ target: { value: '9' } } as unknown as Event);
      speak.mockClear();
      study.readAloud();
      expect(speak.mock.calls[0][0].rate).toBe(1.5);
    });
  });
  /** Loads the page as if on a touch screen and switches to swipe mode. */
  function loadInSwipeMode() {
    const loaded = load();
    loaded.study.touchCapable.set(true);
    loaded.study.toggleNavMode();
    loaded.fixture.detectChanges();
    return loaded;
  }

  describe('button mode and swipe mode', () => {
    /** The one place that says which mode is on: the switch button on touch screens, a plain label otherwise. */
    const modeLabel = (el: HTMLElement) =>
      (el.querySelector('.mode-switch') ?? el.querySelector('.mode-label'))?.textContent?.trim();
    const switchButton = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('.mode-switch');
    const mainLabels = (el: HTMLElement) =>
      Array.from(el.querySelectorAll('.main-action button')).map((b) => b.textContent!.trim());

    function fakeMatchMedia(mobile: boolean) {
      const original = window.matchMedia;
      window.matchMedia = ((q: string) => ({
        matches: mobile && (q.includes('coarse') || q.includes('hover: none')),
        media: q,
      })) as any;
      return () => {
        window.matchMedia = original;
      };
    }

    it('starts a PC in button mode and always shows which mode is on', () => {
      const restore = fakeMatchMedia(false);
      try {
        const { study, el } = load();
        expect(study.navMode()).toBe('buttons');
        expect(modeLabel(el)).toBe('Button mode');
      } finally {
        restore();
      }
    });

    it('starts a phone in swipe mode with no tip banner, and one button that says it all', () => {
      const restore = fakeMatchMedia(true);
      try {
        expect(isMobile()).toBe(true);
        const { study, el } = load();
        expect(study.navMode()).toBe('swipe');
        expect(modeLabel(el)).toBe('Swipe mode · tap for buttons');
        expect(el.querySelector('.mode-label')).toBeNull();
        expect(el.querySelector('.swipe-nudge')).toBeNull();
        expect(el.textContent).not.toContain('Cards swipe here');
      } finally {
        restore();
      }
    });

    it('rocks a flipped card until the first swipe, then never again on this device', () => {
      const restore = fakeMatchMedia(true);
      try {
        const { study, el, fixture } = load();
        study.flip();
        fixture.detectChanges();
        expect(el.querySelector('.card')?.classList).toContain('nudge');

        study.dragStart({ clientX: 100 });
        study.dragMove({ clientX: 220 });
        study.dragEnd();
        study.flip(); // the click after the drag
        study.flip();
        fixture.detectChanges();
        expect(el.querySelector('.card')?.classList).not.toContain('nudge');
        expect(localStorage.getItem('flashcards.swipenudge.v1')).toBe('seen');
      } finally {
        restore();
      }
    });

    it('keeps a phone visitor in button mode once they chose it', () => {
      localStorage.setItem('flashcards.navmode.v1', 'buttons');
      const restore = fakeMatchMedia(true);
      try {
        const { study } = load();
        expect(study.navMode()).toBe('buttons');
      } finally {
        restore();
      }
    });

    it('offers no swipe mode on a PC without a touch screen', () => {
      const { study, el, fixture } = load();
      study.touchCapable.set(false);
      fixture.detectChanges();
      expect(switchButton(el)).toBeNull();
      study.toggleNavMode();
      expect(study.navMode()).toBe('buttons');
    });

    it('falls back to button mode when a saved swipe choice meets a device without touch', () => {
      localStorage.setItem('flashcards.navmode.v1', 'swipe');
      const { study, el, fixture } = load();
      study.touchCapable.set(false);
      fixture.detectChanges();
      expect(study.navMode()).toBe('buttons');
      expect(modeLabel(el)).toBe('Button mode');
    });

    it('switches to swipe mode and back on a touch screen, and remembers the choice', () => {
      const { study, el, fixture } = load();
      study.touchCapable.set(true);
      fixture.detectChanges();
      expect(modeLabel(el)).toBe('Button mode · tap for swipe');
      expect(switchButton(el)?.getAttribute('aria-label')).toBe('Button mode is on. Tap to swipe instead.');

      switchButton(el)!.click();
      fixture.detectChanges();
      expect(study.navMode()).toBe('swipe');
      expect(modeLabel(el)).toBe('Swipe mode · tap for buttons');
      expect(switchButton(el)?.getAttribute('aria-label')).toBe('Swipe mode is on. Tap to use buttons instead.');
      expect(localStorage.getItem('flashcards.navmode.v1')).toBe('swipe');

      switchButton(el)!.click();
      fixture.detectChanges();
      expect(study.navMode()).toBe('buttons');
      expect(modeLabel(el)).toBe('Button mode · tap for swipe');
      expect(localStorage.getItem('flashcards.navmode.v1')).toBe('buttons');
    });

    it('ignores swipes in button mode, so the buttons do the work', () => {
      const { study, el, fixture } = load();
      study.touchCapable.set(true);
      study.flip();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 300 });
      study.dragEnd();
      fixture.detectChanges();
      expect(study.dragX()).toBe(0);
      expect(study.progress()).toEqual({});
      expect(study.flipped()).toBe(true);
      expect(mainLabels(el)).toEqual(['Review again', 'Got it']);
    });

    it('in swipe mode, a flipped card shows swipe help in place of the mark buttons', () => {
      const { study, el, fixture } = loadInSwipeMode();
      expect(mainLabels(el)).toEqual(['Show answer']);
      study.flip();
      fixture.detectChanges();
      expect(mainLabels(el)).toEqual([]);
      expect(el.querySelector('.swipe-help')?.textContent).toContain('right for Got it');
      expect(el.querySelector('.card')?.classList).toContain('swipe-mode');
    });

    it('shows Previous and Next only in button mode, and keeps Show answer in both', () => {
      const { el, fixture, study } = load();
      const steps = () => el.querySelectorAll('.controls .step').length;
      expect(steps()).toBe(2);
      study.touchCapable.set(true);
      study.toggleNavMode();
      fixture.detectChanges();
      expect(steps()).toBe(0);
      expect(Array.from(el.querySelectorAll('.main-action button')).map((b) => b.textContent!.trim())).toEqual([
        'Show answer',
      ]);
    });

    it('detects a touch screen from the browser', () => {
      const original = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints');
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
      expect(hasTouch()).toBe(false);
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
      expect(hasTouch()).toBe(true);
      if (original) Object.defineProperty(navigator, 'maxTouchPoints', original);
      else delete (navigator as any).maxTouchPoints;
    });
  });

  describe('phone layout and swiping', () => {
    it('shows Show answer before flipping, then Review again and Got it', () => {
      const { fixture, el, study } = load();
      const labels = () =>
        Array.from(el.querySelectorAll('.main-action button')).map((b) => b.textContent!.trim());
      expect(labels()).toEqual(['Show answer']);
      study.flip();
      fixture.detectChanges();
      expect(labels()).toEqual(['Review again', 'Got it']);
    });

    it('marks a flipped card as known on a swipe right and to review on a swipe left', () => {
      const { study } = loadInSwipeMode();
      study.flip();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 200 });
      study.dragEnd();
      study.flip(); // the click the browser fires after the drag is ignored
      expect(study.progress()['q1']).toBe('known');
      expect(study.current().id).toBe('q2');
      expect(study.flipped()).toBe(false);

      study.flip();
      study.dragStart({ clientX: 200 });
      study.dragMove({ clientX: 100 });
      study.dragEnd();
      study.flip();
      expect(study.progress()['q2']).toBe('review');
    });

    it('ignores short drags and swipes on a card that is not flipped', () => {
      const { study } = loadInSwipeMode();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 300 });
      study.dragEnd();
      study.flip(); // the click after the drag
      expect(study.progress()).toEqual({});
      expect(study.flipped()).toBe(false);

      study.flip();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 140 });
      study.dragEnd();
      expect(study.progress()).toEqual({});
      expect(study.dragX()).toBe(0);
    });

    it('does not flip the card when a drag ends with a click', () => {
      const { study } = loadInSwipeMode();
      study.dragStart({ clientX: 100 });
      study.dragMove({ clientX: 130 });
      study.dragEnd();
      study.flip(); // the click the browser fires after the drag
      expect(study.flipped()).toBe(false);
      study.flip();
      expect(study.flipped()).toBe(true);
    });

    it('fills the progress ring with the share of cards marked Got it', () => {
      const { study } = load();
      expect(study.knownPercent()).toBe(0);
      study.flip();
      study.mark('known');
      expect(study.knownPercent()).toBe(33);
    });

    it('counts the filters that are switched on', () => {
      const { study } = load();
      expect(study.activeFilterCount()).toBe(0);
      study.type.set('Technical');
      study.shuffled.set(true);
      expect(study.activeFilterCount()).toBe(2);
    });
  });
});
