import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import StyleCard from '../components/public-booking/StyleCard';
import { buildMediaList } from '../components/public-booking/media';

// The studio's clips: a style can have a video and no cover photo at all
const clipOnly = {
  id: 'svc-fulani',
  name: 'Fulani braid',
  category: 'Other Braids',
  images: [{ id: 'vid-fulani', image_url: '/uploads/fulani.mp4', ranking: 1, media_type: 'video' }]
};
const clipOnly2 = {
  id: 'svc-patewo',
  name: 'Patewo bun',
  category: 'Other Braids',
  images: [{ id: 'vid-patewo', image_url: '/uploads/patewo.mp4', ranking: 1, media_type: 'video' }]
};
const clipOnly3 = {
  id: 'svc-mohawk',
  name: 'Mohawk braid',
  category: 'Other Braids',
  images: [{ id: 'vid-mohawk', image_url: '/uploads/mohawk.mp4', ranking: 1, media_type: 'video' }]
};
const photoAndClip = {
  id: 'svc-knotless',
  name: 'Small Knotless Braids',
  category: 'Knotless Braids',
  images: [
    { id: 'img-knotless', image_url: '/uploads/knotless.jpg', ranking: 1, media_type: 'image' },
    { id: 'vid-knotless', image_url: '/uploads/knotless.mp4', ranking: 2, media_type: 'video' }
  ]
};

const playMock = jest.fn().mockResolvedValue(undefined);
const pauseMock = jest.fn();

// Every card starts fully on screen; a test can move one out through `observers`
let observers = [];
class ViewObserver {
  constructor(callback) {
    this.callback = callback;
    observers.push(this);
  }

  observe(target) {
    this.callback([{ isIntersecting: true, intersectionRatio: 1, target }]);
  }

  unobserve() {}
  disconnect() {}
}

const card = (service, props = {}) => (
  <StyleCard service={service} media={buildMediaList(service)} onSelect={jest.fn()} {...props} />
);
const playButton = (service) => screen.getByRole('button', { name: `Play ${service.name} video` });
const clipOf = (service) => screen.getByLabelText(`${service.name} video`);
const isShown = (el) => el.className.includes('opacity-100');
const mediaEvent = (el, type) =>
  act(() => {
    fireEvent(el, new Event(type));
  });
const defineMedia = (el, prop, value) =>
  Object.defineProperty(el, prop, { value, configurable: true, writable: true });

describe('StyleCard with a clip and no cover photo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    observers = [];
    window.IntersectionObserver = ViewObserver;
    HTMLMediaElement.prototype.play = playMock;
    HTMLMediaElement.prototype.pause = pauseMock;
  });

  test('offers Play before the clip starts, and shows the first frame once the browser has it', () => {
    render(card(clipOnly, { autoplay: false }));

    // Nothing has loaded yet: the initials hold the card and the clip can be asked for
    const clip = clipOf(clipOnly);
    expect(clip).toHaveAttribute('preload', 'metadata');
    expect(isShown(clip)).toBe(false);
    expect(screen.getByText('FU')).toBeInTheDocument();
    expect(playButton(clipOnly)).toBeInTheDocument();

    // The first frame is the cover, with the clip's length on the badge
    defineMedia(clip, 'duration', 14.2);
    mediaEvent(clip, 'loadedmetadata');
    mediaEvent(clip, 'loadeddata');
    expect(isShown(clip)).toBe(true);
    expect(playButton(clipOnly)).toHaveTextContent('0:14');
  });

  test('tapping Play runs the clip even with videos off, and the badge waits for it to finish', () => {
    render(card(clipOnly, { autoplay: false }));
    const clip = clipOf(clipOnly);
    mediaEvent(clip, 'loadeddata');

    fireEvent.click(playButton(clipOnly));
    expect(playMock).toHaveBeenCalledTimes(1);
    expect(playMock.mock.instances[0]).toBe(clip);
    expect(clip.muted).toBe(true);

    // Running: no badge, and sound can be switched on
    mediaEvent(clip, 'playing');
    expect(screen.queryByRole('button', { name: `Play ${clipOnly.name} video` })).toBeNull();
    expect(screen.getByRole('button', { name: `Unmute ${clipOnly.name} video` })).toBeInTheDocument();

    // The browser stops the clip (a call, a switched app): the badge comes back
    mediaEvent(clip, 'pause');
    expect(playButton(clipOnly)).toBeInTheDocument();
    expect(isShown(clip)).toBe(true);

    // Scrolling past the card and back does not lose the frame
    act(() => observers[0].callback([{ isIntersecting: true, intersectionRatio: 0.2, target: clip.closest('article') }]));
    act(() => observers[0].callback([{ isIntersecting: true, intersectionRatio: 1, target: clip.closest('article') }]));
    expect(isShown(clipOf(clipOnly))).toBe(true);
  });

  test('rests on the first frame when the clip ends, can be replayed, and gives up its turn', () => {
    render(
      <>
        {card(clipOnly, { autoplay: true })}
        {card(clipOnly2, { autoplay: true })}
        {card(clipOnly3, { autoplay: true })}
      </>
    );

    // Two clips stream at a time; the third waits
    const first = clipOf(clipOnly);
    const third = clipOf(clipOnly3);
    expect(playMock).toHaveBeenCalledTimes(2);
    expect(playMock.mock.instances).not.toContain(third);

    // The first clip finishes on screen
    let position = 6;
    Object.defineProperty(first, 'currentTime', { configurable: true, get: () => position, set: (v) => { position = v; } });
    mediaEvent(first, 'loadeddata');
    mediaEvent(first, 'playing');
    mediaEvent(first, 'ended');

    // It rests on its opening frame with Play back on offer
    expect(position).toBe(0);
    expect(isShown(first)).toBe(true);
    expect(playButton(clipOnly)).toBeInTheDocument();

    // Its turn passes to the waiting card
    expect(playMock).toHaveBeenCalledTimes(3);
    expect(playMock.mock.instances[2]).toBe(third);

    // Asking for it again replays it
    fireEvent.click(playButton(clipOnly));
    expect(playMock).toHaveBeenCalledTimes(4);
    expect(playMock.mock.instances[3]).toBe(first);
  });

  test('a clip the visitor taps for does not wait behind the automatic ones', () => {
    render(
      <>
        {card(clipOnly, { autoplay: true })}
        {card(clipOnly2, { autoplay: true })}
        {card(clipOnly3, { autoplay: false })}
      </>
    );
    expect(playMock).toHaveBeenCalledTimes(2);

    fireEvent.click(playButton(clipOnly3));
    expect(playMock).toHaveBeenCalledTimes(3);
    expect(playMock.mock.instances[2]).toBe(clipOf(clipOnly3));
  });

  test('a browser that refuses to start the clip still leaves a Play button that works', () => {
    playMock.mockRejectedValueOnce(new DOMException('autoplay is not allowed'));
    render(card(clipOnly, { autoplay: true }));
    const clip = clipOf(clipOnly);

    // Refused, and nothing is hidden: the clip can be started by hand
    mediaEvent(clip, 'loadeddata');
    expect(isShown(clip)).toBe(true);
    fireEvent.click(playButton(clipOnly));
    expect(playMock).toHaveBeenCalledTimes(2);
    expect(playMock.mock.instances[1]).toBe(clip);
  });
});

describe('StyleCard with a cover photo and a clip', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    observers = [];
    window.IntersectionObserver = ViewObserver;
    HTMLMediaElement.prototype.play = playMock;
    HTMLMediaElement.prototype.pause = pauseMock;
  });

  test('the photo holds the card until the clip runs, and takes it back when the clip ends', async () => {
    render(card(photoAndClip, { autoplay: true }));
    const name = photoAndClip.name;

    // The photo first; the badge tells a clip is waiting
    const photo = screen.getByRole('img', { name });
    expect(photo).toHaveAttribute('src', expect.stringContaining('/uploads/knotless.jpg'));
    expect(document.querySelector('video')).toBeNull();
    expect(playButton(photoAndClip)).toBeInTheDocument();

    // The photo hands over to the clip, which stays hidden until it is running
    await waitFor(() => expect(playMock).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const clip = clipOf(photoAndClip);
    expect(clip).toHaveAttribute('src', expect.stringContaining('/uploads/knotless.mp4'));
    expect(playMock.mock.instances[0]).toBe(clip);
    expect(isShown(clip)).toBe(false);
    expect(document.querySelector('img[aria-hidden="true"]')).toHaveAttribute('src', expect.stringContaining('/uploads/knotless.jpg'));
    expect(playMock).toHaveBeenCalledTimes(1);

    mediaEvent(clip, 'playing');
    expect(isShown(clip)).toBe(true);
    expect(screen.queryByRole('button', { name: `Play ${name} video` })).toBeNull();

    // Over: back to the photo, once per visit
    mediaEvent(clip, 'ended');
    expect(document.querySelector('video')).toBeNull();
    expect(screen.getByRole('img', { name })).toHaveAttribute('src', expect.stringContaining('/uploads/knotless.jpg'));
    expect(playButton(photoAndClip)).toBeInTheDocument();
    await act(async () => { await new Promise((r) => setTimeout(r, 2500)); });
    expect(playMock).toHaveBeenCalledTimes(1);
  });
});
