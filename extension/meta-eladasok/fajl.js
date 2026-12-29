// A Meta oldalán: ha az oldal a jelentést a böngészőben rakja össze (blob:), megjegyezzük az utolsót, hogy a letöltött fájl átvehető legyen.
// Az oldalon semmit nem változtat, és magától semmit nem küld.
(() => {
  const real = URL.createObjectURL;
  URL.createObjectURL = function (b) {
    const u = real.call(URL, b);
    if (b instanceof Blob && b.size > 0 && b.size <= 10_000_000) window.__arctaviaFajl = { url: u, blob: b };
    return u;
  };
})();
