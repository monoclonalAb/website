"use strict";

// Land the masthead links on the open alphabet, not behind the curtain.
window.addEventListener(
  "pagereveal",
  (event) => {
    if (!event.viewTransition) return;
    const hero = document.querySelector(".hero");
    for (const animation of hero.getAnimations({ subtree: true })) {
      animation.finish();
    }
  },
  { once: true },
);
