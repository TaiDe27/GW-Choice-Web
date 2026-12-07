// fingerprint.js
// 浏览器指纹：只用于“每台设备终身只能试玩一次”，在本地算出 SHA-256 后只把哈希发给服务器。
// 不含浏览器版本号，避免浏览器升级后变化
(function () {
  function canvasPrint() {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 60;
      const ctx = canvas.getContext('2d');
      ctx.textBaseline = 'top';
      ctx.font = '16px Arial';
      ctx.fillStyle = '#f60';
      ctx.fillRect(100, 1, 62, 20);
      ctx.fillStyle = '#069';
      ctx.fillText('GW: Choice \u221e \ud83c\udf0c', 2, 15);
      ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
      ctx.fillText('GW: Choice \u221e \ud83c\udf0c', 4, 17);
      return canvas.toDataURL();
    } catch (err) {
      return '';
    }
  }

  function webglPrint() {
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      if (!gl) return '';
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return [
        info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        gl.getParameter(gl.MAX_TEXTURE_SIZE)
      ].join('|');
    } catch (err) {
      return '';
    }
  }

  // 用文字宽度判断装了哪些常见字体
  function fontsPrint() {
    const fonts = ['Arial', 'Courier New', 'Georgia', 'Helvetica', 'Times New Roman', 'Verdana', 'Tahoma', 'Trebuchet MS',
      'Palatino', 'Garamond', 'Comic Sans MS', 'Impact', 'Menlo', 'Monaco', 'Consolas', 'Segoe UI', 'Roboto',
      'PingFang SC', 'Microsoft YaHei', 'Noto Sans', 'Ubuntu', 'Hiragino Sans'];
    const ctx = document.createElement('canvas').getContext('2d');
    const sample = 'mmmmmmmmmmlli10OO';
    const width = font => {
      ctx.font = '72px ' + font;
      return ctx.measureText(sample).width;
    };
    const base = width('monospace');
    return fonts.filter(font => width('"' + font + '", monospace') !== base).join(',');
  }

  async function sha256(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  }

  let cached = null;
  window.getFingerprint = function () {
    if (!cached) {
      const nav = navigator;
      const parts = [
        nav.platform,
        (nav.languages || [nav.language]).join(','),
        nav.hardwareConcurrency,
        nav.deviceMemory,
        nav.maxTouchPoints,
        screen.width + 'x' + screen.height + 'x' + screen.colorDepth,
        window.devicePixelRatio,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        canvasPrint(),
        webglPrint(),
        fontsPrint()
      ];
      cached = sha256(parts.join('##')).catch(() => '');
    }
    return cached;
  };
})();
