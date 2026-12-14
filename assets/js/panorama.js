/**
 * Panorama 360° na stronie głównej. Bez bibliotek: jeden shader WebGL.
 * Przy przewijaniu osiedle rozwija się z „małej planety” do widoku z ulicy,
 * potem można się rozglądać (mysz, palec, strzałki).
 */
(function () {
  'use strict';
  var root = document.querySelector('[data-pano]');
  if (!root) return;
  root.classList.add('no-gl'); // zdjęcie zastępcze pobieramy tylko, gdy WebGL nie zadziała
  var canvas = root.querySelector('canvas');
  var gl = canvas.getContext('webgl', { antialias: false, alpha: false }) || canvas.getContext('experimental-webgl');
  if (!gl) return; // zostaje sekcja ze zdjęciem zastępczym

  var pin = root.querySelector('.op-360__pin');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var RAD = Math.PI / 180;

  var VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  // k=1: zwykła perspektywa; k=0.5: projekcja stereograficzna (mała planeta)
  // bez tego przy mipmapach na łączeniu brzegów zdjęcia widać pionową kreskę
  if (!gl.getExtension('OES_standard_derivatives')) return;
  var FRAG = '#extension GL_OES_standard_derivatives : enable\nprecision highp float;uniform sampler2D t;uniform vec2 res;uniform float f,k,yaw,pitch;' +
    'void main(){vec2 p=gl_FragCoord.xy-.5*res;float r=max(length(p),.0001);' +
    'float th=min(atan(r*k/f)/k,3.14159);vec3 c=vec3(sin(th)*p/r,cos(th));' +
    'float cp=cos(pitch),sp=sin(pitch),cy=cos(yaw),sy=sin(yaw);' +
    'vec3 q=vec3(c.x,c.y*cp+c.z*sp,-c.y*sp+c.z*cp);' +
    'vec3 d=vec3(q.x*cy+q.z*sy,q.y,-q.x*sy+q.z*cy);' +
    'float u=atan(d.x,d.z)/6.2831853+.5;float v=.5-asin(clamp(d.y,-1.,1.))/3.14159265;' +
    'float a=fract(u),b=fract(u+.5)-.5;' +
    'gl_FragColor=texture2D(t,vec2(fwidth(a)<=fwidth(b)+.00001?a:b,v));}';

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  }
  var vs = shader(gl.VERTEX_SHADER, VERT), fs = shader(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return;
  var prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  var buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  var U = {};
  ['res', 'f', 'k', 'yaw', 'pitch'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });

  var ready = false, visible = false, raf = 0, last = 0;
  var userYaw = 0, userPitch = -3 * RAD;
  var drag = null, idleAt = 0;
  var view = { yaw: 0, pitch: 0, f: 1, k: 1, w: 1, h: 1, p: reduced ? 1 : 0 };

  if (!reduced) root.classList.add('is-scrolly');
  root.classList.remove('no-gl');

  function load() {
    var img = new Image();
    img.onload = function () {
      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      var an = gl.getExtension('EXT_texture_filter_anisotropic');
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      ready = true;
      root.classList.add('is-ready');
      wake();
    };
    // duży plik (8192 px) tylko na dużych ekranach z myszką; telefon dostaje 4096 px
    var saving = navigator.connection && navigator.connection.saveData;
    var hd = !saving && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 8192 &&
      window.matchMedia('(min-width: 1024px) and (pointer: fine)').matches;
    img.src = root.getAttribute(hd ? 'data-pano-hd' : 'data-pano');
  }

  function smooth(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }

  function progress() {
    if (reduced) return 1;
    var header = document.querySelector('.op-header');
    var top = header ? header.offsetHeight : 0;
    var r = root.getBoundingClientRect();
    var run = r.height - pin.offsetHeight;
    return run > 0 ? Math.max(0, Math.min(1, (top - r.top) / run)) : 1;
  }

  function size() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    view.w = canvas.clientWidth; view.h = canvas.clientHeight;
  }

  function compute() {
    var p = progress();
    view.p = p;
    var e = smooth(p / 0.75);
    var w = view.w, h = view.h;
    var endF = w >= h ? (w / 2) / Math.tan(50 * RAD) : (h / 2) / Math.tan(42 * RAD);
    var startF = Math.min(w, h) * 0.15;
    view.f = startF * Math.pow(endF / startF, e);
    view.k = 0.5 + 0.5 * e;
    view.pitch = -90 * RAD * (1 - e) + userPitch * e;
    view.yaw = userYaw + (1 - e) * 140 * RAD;
    root.classList.toggle('is-landed', p > 0.7);
  }

  function draw() {
    var s = canvas.width / view.w;
    gl.uniform2f(U.res, canvas.width, canvas.height);
    gl.uniform1f(U.f, view.f * s);
    gl.uniform1f(U.k, view.k);
    gl.uniform1f(U.yaw, view.yaw);
    gl.uniform1f(U.pitch, view.pitch);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function frame(t) {
    raf = 0;
    if (!ready || !visible || document.hidden) return;
    var dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016);
    last = t;
    if (!reduced && !drag && t > idleAt) userYaw += dt * 3.5 * RAD;
    size(); compute(); draw();
    if (!reduced || drag) raf = requestAnimationFrame(frame);
  }
  function wake() { if (!raf && ready && visible) { last = 0; raf = requestAnimationFrame(frame); } }
  function touched() { idleAt = performance.now() + 5000; wake(); }

  canvas.addEventListener('pointerdown', function (e) {
    if (e.button > 0) return;
    drag = { x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse' };
    canvas.setPointerCapture(e.pointerId);
    root.classList.add('is-drag', 'is-used');
    touched();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var perPx = 1 / view.f;
    userYaw -= (e.clientX - drag.x) * perPx;
    if (drag.mouse) userPitch = Math.max(-55 * RAD, Math.min(55 * RAD, userPitch + (e.clientY - drag.y) * perPx));
    drag.x = e.clientX; drag.y = e.clientY;
    touched();
  });
  function release() { drag = null; root.classList.remove('is-drag'); }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('keydown', function (e) {
    var dy = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    var dp = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (!dy && !dp) return;
    e.preventDefault();
    userYaw += dy * 8 * RAD;
    userPitch = Math.max(-55 * RAD, Math.min(55 * RAD, userPitch + dp * 5 * RAD));
    touched();
  });

  window.addEventListener('scroll', wake, { passive: true });
  window.addEventListener('resize', wake);
  document.addEventListener('visibilitychange', wake);
  if ('IntersectionObserver' in window) {
    // obraz pobieramy dopiero, gdy sekcja jest blisko
    var near = new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) { near.disconnect(); load(); }
    }, { rootMargin: '600px 0px' });
    near.observe(root);
    new IntersectionObserver(function (en) { visible = en[0].isIntersecting; wake(); }).observe(root);
  } else { visible = true; load(); }
})();
