const test = require("node:test");
const assert = require("node:assert/strict");
const {
  transformPosition,
  mobileWorldScale,
  cameraPositionForCenter,
  classifyHandGesture,
} = require("../public/perspective.js");

test("blue perspective is a reversible 180 degree coordinate transform", () => {
  const world = { width: 1600, height: 1000 };
  const star = { width: 42, height: 42 };
  const canonical = { x: 669, y: 274 };
  const blueView = transformPosition(canonical, star, world, true);

  assert.deepEqual(blueView, { x: 889, y: 684 });
  assert.deepEqual(transformPosition(blueView, star, world, true), canonical);
  assert.deepEqual(
    transformPosition(canonical, star, world, false),
    canonical,
  );
});

test("touch hand gestures separate horizontal scrolling from card dragging", () => {
  assert.equal(classifyHandGesture("touch", 4, 3), "pending");
  assert.equal(classifyHandGesture("touch", 30, 8), "scroll");
  assert.equal(classifyHandGesture("touch", 8, -30), "drag");
  assert.equal(classifyHandGesture("mouse", 30, 8), "drag");
});

test("mobile camera keeps game pieces readable in portrait and landscape", () => {
  const world = { width: 1600, height: 1000 };
  assert.equal(mobileWorldScale({ width: 390, height: 640 }, world), 0.64);
  assert.equal(mobileWorldScale({ width: 844, height: 250 }, world), 0.5275);

  assert.deepEqual(
    cameraPositionForCenter(
      { x: 800, y: 500 },
      { width: 390, height: 640 },
      world,
      0.64,
    ),
    { left: -317, top: 0 },
  );
});
