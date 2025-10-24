//===========Read ?src= and load the iframe============//
(function(){
  const params = new URLSearchParams(location.search);
  const src = params.get("src") || "about:blank";
  const iframe = document.getElementById("player");
  const size = document.getElementById("size");
  const grow = document.getElementById("grow");
  const closeBtn = document.getElementById("close");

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

  closeBtn.onclick = () => window.close();
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") window.close(); });
})();
