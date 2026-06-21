(function registerPerspective(globalScope) {
  function transformPosition(position, size, world, rotated) {
    if (!rotated) return { x: position.x, y: position.y };
    return {
      x: world.width - position.x - size.width,
      y: world.height - position.y - size.height,
    };
  }

  function mobileWorldScale(viewport, world) {
    const strongestFit = Math.max(
      viewport.width / world.width,
      viewport.height / world.height,
    );
    return Math.max(0.48, Math.min(0.72, strongestFit));
  }

  function cameraPositionForCenter(center, viewport, world, scale) {
    const scaledWidth = world.width * scale;
    const scaledHeight = world.height * scale;
    const desiredLeft = viewport.width / 2 - center.x * scale;
    const desiredTop = viewport.height / 2 - center.y * scale;
    const left =
      scaledWidth <= viewport.width
        ? (viewport.width - scaledWidth) / 2
        : Math.max(viewport.width - scaledWidth, Math.min(0, desiredLeft));
    const top =
      scaledHeight <= viewport.height
        ? (viewport.height - scaledHeight) / 2
        : Math.max(viewport.height - scaledHeight, Math.min(0, desiredTop));
    return { left, top };
  }

  function classifyHandGesture(pointerType, deltaX, deltaY, threshold = 8) {
    if (Math.hypot(deltaX, deltaY) < threshold) return "pending";
    if (
      pointerType === "touch" &&
      Math.abs(deltaX) > Math.abs(deltaY) * 1.1
    ) {
      return "scroll";
    }
    return "drag";
  }

  const api = {
    transformPosition,
    mobileWorldScale,
    cameraPositionForCenter,
    classifyHandGesture,
  };
  globalScope.ToyBattlePerspective = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
