// Hidden page that takes Rey's screenshots: one video frame of a screen, cropped, scaled and
// JPEG-encoded here, in a renderer process. Electron's desktopCapturer did the same on the main
// thread and froze Rey for 0.5-1.2 s after every talk-key press (scripts/press-latency.js).
// Main calls grabScreen only on an explicit user action; the stream stops as soon as the frame is
// taken. Windows Rey marks as content-protected are left out of the frame by Windows.
'use strict';

/**
 * @param {{ sourceId:string, maxWidth:number, maxHeight:number,
 *   crop:{x:number,y:number,width:number,height:number}, outWidth:number, outHeight:number, quality:number,
 *   timeoutMs?:number }} req
 *   crop in fractions (0..1) of the screen; out size in pixels
 * @returns {Promise<string>} a JPEG data URL
 */
window.grabScreen = async function grabScreen(req) {
  // Own deadline: main gives up after its timeout, and a frame that never comes (or a stream
  // granted late) must not leave the screen being captured.
  let stream = null; let expired = false; let timer;
  const stop = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { expired = true; stop(); reject(new Error('screen capture timed out')); }, req.timeoutMs || 3500);
  });
  const work = (async () => {
    const granted = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: req.sourceId, maxWidth: req.maxWidth, maxHeight: req.maxHeight } },
    });
    if (expired) { granted.getTracks().forEach((t) => t.stop()); throw new Error('screen capture timed out'); }
    stream = granted;
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    await new Promise((resolve) => video.requestVideoFrameCallback(() => resolve()));
    if (expired) throw new Error('screen capture timed out');
    const vw = video.videoWidth; const vh = video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = req.outWidth; canvas.height = req.outHeight;
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(video, req.crop.x * vw, req.crop.y * vh, req.crop.width * vw, req.crop.height * vh, 0, 0, req.outWidth, req.outHeight);
    return canvas.toDataURL('image/jpeg', req.quality);
  })();
  work.catch(() => {}); // when the deadline wins, the late failure is expected
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
    stop();
  }
};
