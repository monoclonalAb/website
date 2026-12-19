"use strict";

// Land the masthead links on the open alphabet. A pair already swimming
// in the gutter should stay visible even without native page transitions.
const hero = document.querySelector(".hero");
function reveal() {
  for (const animation of hero.getAnimations({ subtree: true })) {
    animation.finish();
  }
}

// A cached Home may have been left while the curtain was still lifting.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    hero.dataset.returning = "";
    reveal();
  }
});

if (hero.hasAttribute("data-returning")) reveal();
else window.addEventListener("pagereveal", (event) => {
  if (event.viewTransition) reveal();
}, { once: true });
