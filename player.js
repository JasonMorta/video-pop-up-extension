//===========Load iframe src and simple controls============//
(function(){
  const q = new URLSearchParams(location.search);
  const src = q.get("src") || "about:blank";

  const iframe = document.getElementById("player");
  const size   = document.getElementById("size");
  const grow   = document.getElementById("grow");
  const closeB = document.getElementById("close");

  let w = 800, h = 450;
  function apply(){ iframe.style.width = w + "px"; iframe.style.height = h + "px"; size.textContent = `${w} x ${h}`; }

  iframe.src = src;
  apply();

  grow.onclick = () => {
    const maxW = Math.floor(window.innerWidth * 0.95);
    w += 50; h = Math.round(w * 9 / 16);
    if (w > maxW) { w = 320; h = 180; }
    apply();
  };

  closeB.onclick = () => window.close();
  window.addEventListener("keydown", e => { if (e.key === "Escape") window.close(); });
})();
