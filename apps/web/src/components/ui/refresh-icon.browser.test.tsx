import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { RefreshIcon } from "./refresh-icon";
import { Spinner } from "./spinner";

it("centers both refresh arcs and arrowheads on the viewBox", async () => {
  await using screen = await render(<RefreshIcon size="md" />);
  const svg = screen.container.querySelector("svg")!;
  const box = svg.getBBox();
  expect(box.x + box.width / 2).toBeCloseTo(12);
  expect(box.y + box.height / 2).toBeCloseTo(12);
  const arcs = svg.querySelectorAll<SVGPathElement>("path[d*='A']");
  expect(arcs).toHaveLength(2);
  for (const arc of arcs) {
    for (let i = 0; i <= 16; i++) {
      const { x, y } = arc.getPointAtLength((arc.getTotalLength() * i) / 16);
      expect(Math.hypot(x - 12, y - 12)).toBeCloseTo(8.5, 2);
    }
  }
});

it("rotates artwork without moving translated icons", async () => {
  const style = { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  await using screen = await render(
    <div className="relative size-16">
      <RefreshIcon refreshing className="absolute size-4" style={style} />
      <Spinner className="absolute size-4" style={style} />
    </div>,
  );
  const parent = screen.container.firstElementChild!.getBoundingClientRect();
  for (const svg of screen.container.querySelectorAll("svg")) {
    const art = svg.querySelector<SVGGraphicsElement>("g, path")!;
    const [spin] = art.getAnimations();
    spin!.pause();
    const duration = Number(spin!.effect!.getTiming().duration);
    for (let step = 0; step <= 16; step++) {
      spin!.currentTime = (duration * step) / 16;
      const matrix = art.getScreenCTM()!;
      const center = new DOMPoint(12, 12).matrixTransform(matrix);
      expect(center.x).toBeCloseTo(parent.x + parent.width / 2);
      expect(center.y).toBeCloseTo(parent.y + parent.height / 2);
      expect(matrix.b / Math.hypot(matrix.a, matrix.b)).toBeCloseTo(Math.sin((step * Math.PI) / 8));
    }
  }
});
