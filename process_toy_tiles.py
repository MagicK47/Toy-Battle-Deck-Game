from __future__ import annotations

import argparse
import csv
from pathlib import Path

import cv2
import numpy as np


CANVAS_W = 720
CANVAS_H = 960


def imread(path: Path) -> np.ndarray:
    data = np.fromfile(path, dtype=np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if image is None:
        raise RuntimeError(f"Cannot read image: {path}")
    return image


def imwrite(path: Path, image: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ext = path.suffix.lower() or ".png"
    ok, encoded = cv2.imencode(ext, image)
    if not ok:
        raise RuntimeError(f"Cannot encode image: {path}")
    encoded.tofile(path)


def detect_tiles(image: np.ndarray) -> list[np.ndarray]:
    scale = 0.25
    small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    val = hsv[:, :, 2]

    # Every tile has one continuous, very dark recessed picture panel. It remains
    # detectable even where reflections interrupt the glossy red/blue outer frame.
    mask = (val < 92).astype(np.uint8) * 255
    mask = cv2.morphologyEx(
        mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    )
    mask = cv2.morphologyEx(
        mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    )

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidates: list[tuple[float, np.ndarray]] = []
    for contour in contours:
        area = cv2.contourArea(contour)
        x, y, w, h = cv2.boundingRect(contour)
        ratio = w / max(h, 1)
        if 2500 < area < 40000 and 0.40 < ratio < 1.50 and h > 70:
            candidates.append(
                (float((x + w / 2) / scale), float((y + h / 2) / scale), contour / scale)
            )

    # A bright character (especially the yellow duck) can split one dark panel into
    # two qualifying contours. Merge only very close fragments before row sorting.
    if candidates:
        widths = [cv2.boundingRect(item[2].astype(np.int32))[2] for item in candidates]
        heights = [cv2.boundingRect(item[2].astype(np.int32))[3] for item in candidates]
        merge_dx = float(np.median(widths)) * 0.82
        merge_dy = float(np.median(heights)) * 0.58
        used = [False] * len(candidates)
        merged = []
        for i, item in enumerate(candidates):
            if used[i]:
                continue
            group = [item]
            used[i] = True
            for j in range(i + 1, len(candidates)):
                if used[j]:
                    continue
                if abs(item[0] - candidates[j][0]) < merge_dx and abs(
                    item[1] - candidates[j][1]
                ) < merge_dy:
                    group.append(candidates[j])
                    used[j] = True
            all_points = np.concatenate([entry[2] for entry in group], axis=0)
            hull = cv2.convexHull(np.round(all_points).astype(np.int32))
            moments = cv2.moments(hull)
            cx = moments["m10"] / moments["m00"]
            cy = moments["m01"] / moments["m00"]
            merged.append((cx, cy, hull.astype(np.float32)))
        candidates = merged

    # Sort by visual rows, then left-to-right. Perspective makes same-row Y values differ.
    candidates.sort(key=lambda item: item[1])
    heights = [cv2.boundingRect(item[2].astype(np.int32))[3] for item in candidates]
    tolerance = (float(np.median(heights)) if heights else 400.0) * 0.42
    rows: list[list[tuple[float, float, np.ndarray]]] = []
    for item in candidates:
        if not rows or abs(item[1] - np.mean([v[1] for v in rows[-1]])) > tolerance:
            rows.append([item])
        else:
            rows[-1].append(item)
    ordered = []
    for row in rows:
        ordered.extend(sorted(row, key=lambda item: item[0]))
    return [np.round(item[2]).astype(np.int32) for item in ordered]


def contour_row_edges(contour: np.ndarray, y: float, tolerance: int) -> tuple[float, float]:
    pts = contour.reshape(-1, 2)
    rows = pts[np.abs(pts[:, 1] - y) <= tolerance]
    if len(rows) < 2:
        rows = pts[np.argsort(np.abs(pts[:, 1] - y))[: max(12, len(pts) // 20)]]
    return float(rows[:, 0].min()), float(rows[:, 0].max())


def order_box(points: np.ndarray) -> np.ndarray:
    points = points.astype(np.float32)
    result = np.zeros((4, 2), np.float32)
    sums = points.sum(axis=1)
    diffs = np.diff(points, axis=1).reshape(-1)
    result[0] = points[np.argmin(sums)]
    result[2] = points[np.argmax(sums)]
    result[1] = points[np.argmin(diffs)]
    result[3] = points[np.argmax(diffs)]
    return result


def canonical_shape() -> np.ndarray:
    scale = 4
    mask = np.zeros((CANVAS_H * scale, CANVAS_W * scale), np.uint8)
    points = np.array(
        [
            [225, 25],
            [495, 25],
            [535, 65],
            [535, 185],
            [660, 215],
            [675, 875],
            [640, 925],
            [80, 925],
            [45, 875],
            [60, 215],
            [185, 185],
            [185, 65],
        ],
        np.int32,
    )
    cv2.fillPoly(mask, [points * scale], 255)
    mask = cv2.GaussianBlur(mask, (0, 0), 2.2 * scale)
    return cv2.resize(mask, (CANVAS_W, CANVAS_H), interpolation=cv2.INTER_AREA)


def outer_alpha(warped: np.ndarray, side: str) -> np.ndarray:
    lab = cv2.cvtColor(warped, cv2.COLOR_BGR2LAB).astype(np.float32)
    samples = np.concatenate(
        [
            lab[:80, :80].reshape(-1, 3),
            lab[:80, -80:].reshape(-1, 3),
            lab[-80:, :80].reshape(-1, 3),
            lab[-80:, -80:].reshape(-1, 3),
        ]
    )
    background = np.median(samples, axis=0)
    distance = np.linalg.norm(lab - background, axis=2)
    hsv = cv2.cvtColor(warped, cv2.COLOR_BGR2HSV)
    shape = canonical_shape()
    h, s, v = cv2.split(hsv)
    if side == "red":
        frame = (((h < 22) | (h > 160)) & (s > 38) & (v > 20)).astype(np.uint8) * 255
    else:
        frame = ((h > 85) & (h < 155) & (s > 30) & (v > 20)).astype(np.uint8) * 255
    candidate = cv2.bitwise_and(shape, frame)
    candidate = cv2.morphologyEx(
        candidate, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (35, 35))
    )
    contours, _ = cv2.findContours(candidate, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    center = (CANVAS_W // 2, CANVAS_H // 2)
    valid = [c for c in contours if cv2.pointPolygonTest(c, center, False) >= 0]
    plausible = [c for c in valid if cv2.contourArea(c) > CANVAS_W * CANVAS_H * 0.18]
    if plausible:
        best = max(plausible, key=cv2.contourArea)
    else:
        edge_foreground = ((distance > 13) | (v < 210)).astype(np.uint8) * 255
        fallback = cv2.bitwise_and(shape, edge_foreground)
        fallback = cv2.morphologyEx(
            fallback,
            cv2.MORPH_CLOSE,
            cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19)),
        )
        contours, _ = cv2.findContours(fallback, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        valid = [c for c in contours if cv2.pointPolygonTest(c, center, False) >= 0]
        best = max(valid or contours, key=cv2.contourArea)
    alpha = np.zeros(shape.shape, np.uint8)
    cv2.drawContours(alpha, [best], -1, 255, cv2.FILLED)
    alpha = cv2.bitwise_and(alpha, shape)
    alpha = cv2.morphologyEx(
        alpha, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
    )
    alpha = cv2.GaussianBlur(alpha, (0, 0), 0.65)
    return alpha


def panel_box(contour: np.ndarray) -> tuple[np.ndarray, float, float]:
    rect = cv2.minAreaRect(contour.astype(np.float32))
    box = order_box(cv2.boxPoints(rect))
    width = (np.linalg.norm(box[1] - box[0]) + np.linalg.norm(box[2] - box[3])) / 2
    height = (np.linalg.norm(box[3] - box[0]) + np.linalg.norm(box[2] - box[1])) / 2
    return box, float(width), float(height)


def image_side(image: np.ndarray) -> str:
    hsv = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
    h, s, v = cv2.split(hsv)
    valid = (s > 70) & (v > 35)
    red = np.count_nonzero(valid & ((h < 18) | (h > 165)))
    blue = np.count_nonzero(valid & (h > 90) & (h < 150))
    return "red" if red > blue else "blue"


def frame_box(
    image: np.ndarray,
    panel_contour: np.ndarray,
    side: str,
    median_panel_w: float,
    median_panel_h: float,
) -> np.ndarray:
    panel, _, _ = panel_box(panel_contour)
    cx, cy = panel.mean(axis=0)

    def fallback() -> np.ndarray:
        horizontal = ((panel[1] - panel[0]) + (panel[2] - panel[3])) / 2
        vertical = ((panel[3] - panel[0]) + (panel[2] - panel[1])) / 2
        horizontal /= max(np.linalg.norm(horizontal), 1e-6)
        vertical /= max(np.linalg.norm(vertical), 1e-6)
        if horizontal[0] < 0:
            horizontal *= -1
        if vertical[1] < 0:
            vertical *= -1
        center = panel.mean(axis=0) - vertical * (median_panel_h * 0.12)
        half_w = median_panel_w * 0.58
        half_h = median_panel_h * 0.76
        return np.float32(
            [
                center - horizontal * half_w - vertical * half_h,
                center + horizontal * half_w - vertical * half_h,
                center + horizontal * half_w + vertical * half_h,
                center - horizontal * half_w + vertical * half_h,
            ]
        )

    rx = int(median_panel_w * 1.02)
    ry = int(median_panel_h * 1.28)
    x0, x1 = max(0, int(cx - rx)), min(image.shape[1], int(cx + rx))
    y0, y1 = max(0, int(cy - ry)), min(image.shape[0], int(cy + ry))
    roi = image[y0:y1, x0:x1]
    hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
    h, s, v = cv2.split(hsv)
    if side == "red":
        mask = (((h < 20) | (h > 163)) & (s > 48) & (v > 25)).astype(np.uint8) * 255
    else:
        mask = ((h > 88) & (h < 152) & (s > 38) & (v > 25)).astype(np.uint8) * 255
    kernel_size = max(17, int(round(median_panel_w * 0.045)) | 1)
    mask = cv2.morphologyEx(
        mask,
        cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kernel_size, kernel_size)),
    )
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    local_center = (float(cx - x0), float(cy - y0))
    valid = [c for c in contours if cv2.pointPolygonTest(c, local_center, False) >= 0]
    if not valid:
        return fallback()
    best = max(valid, key=cv2.contourArea)
    box = cv2.boxPoints(cv2.minAreaRect(best))
    box[:, 0] += x0
    box[:, 1] += y0
    box = order_box(box)
    width = (np.linalg.norm(box[1] - box[0]) + np.linalg.norm(box[2] - box[3])) / 2
    height = (np.linalg.norm(box[3] - box[0]) + np.linalg.norm(box[2] - box[1])) / 2
    ratio = width / max(height, 1e-6)
    if not (
        1.05 < width / median_panel_w < 2.05
        and 1.20 < height / median_panel_h < 2.35
        and 0.52 < ratio < 0.95
    ):
        return fallback()
    return box


def rectify_tile(
    image: np.ndarray,
    contour: np.ndarray,
    side: str,
    median_panel_w: float,
    median_panel_h: float,
) -> tuple[np.ndarray, np.ndarray]:
    src = frame_box(image, contour, side, median_panel_w, median_panel_h)
    dst = np.float32(
        [
            [45, 25],
            [CANVAS_W - 45, 25],
            [CANVAS_W - 45, CANVAS_H - 35],
            [45, CANVAS_H - 35],
        ]
    )
    matrix = cv2.getPerspectiveTransform(src, dst)

    warped = cv2.warpPerspective(
        image,
        matrix,
        (CANVAS_W, CANVAS_H),
        flags=cv2.INTER_LANCZOS4,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )

    alpha = outer_alpha(warped, side)
    rgba = cv2.cvtColor(warped, cv2.COLOR_BGR2BGRA)
    rgba[:, :, 3] = alpha
    return rgba, matrix


def color_name(rgba: np.ndarray) -> str:
    hsv = cv2.cvtColor(rgba[:, :, :3], cv2.COLOR_BGR2HSV)
    alpha = rgba[:, :, 3]
    region = np.zeros(alpha.shape, bool)
    region[45:285, 130:590] = True
    pixels = hsv[region & (alpha > 128) & (hsv[:, :, 1] > 55)]
    if len(pixels) == 0:
        return "unknown"
    hue = pixels[:, 0]
    red_votes = np.count_nonzero((hue < 18) | (hue > 165))
    blue_votes = np.count_nonzero((hue > 90) & (hue < 150))
    return "red" if red_votes > blue_votes else "blue"


def make_contact_sheet(items: list[tuple[str, np.ndarray]]) -> np.ndarray:
    thumb_w, thumb_h = 240, 320
    cols = 8
    rows = (len(items) + cols - 1) // cols
    sheet = np.full((rows * (thumb_h + 45) + 20, cols * thumb_w + 20, 3), 245, np.uint8)
    for i, (label, rgba) in enumerate(items):
        row, col = divmod(i, cols)
        thumb = cv2.resize(rgba, (thumb_w - 20, thumb_h - 20), interpolation=cv2.INTER_AREA)
        alpha = thumb[:, :, 3:4].astype(np.float32) / 255.0
        rgb = thumb[:, :, :3].astype(np.float32)
        checker = np.full_like(rgb, 225)
        comp = (rgb * alpha + checker * (1 - alpha)).astype(np.uint8)
        x = col * thumb_w + 10
        y = row * (thumb_h + 45) + 10
        sheet[y : y + thumb_h - 20, x : x + thumb_w - 20] = comp
        cv2.putText(
            sheet,
            label,
            (x, y + thumb_h + 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (30, 30, 30),
            1,
            cv2.LINE_AA,
        )
    return sheet


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("images", nargs="+", type=Path)
    args = parser.parse_args()

    args.out.mkdir(parents=True, exist_ok=True)
    counts = {"red": 0, "blue": 0, "unknown": 0}
    sheet_items: list[tuple[str, np.ndarray]] = []
    records = []

    for image_path in args.images:
        image = imread(image_path)
        source_side = image_side(image)
        contours = detect_tiles(image)
        sizes = [panel_box(contour)[1:] for contour in contours]
        median_panel_w = float(np.median([size[0] for size in sizes]))
        median_panel_h = float(np.median([size[1] for size in sizes]))
        for source_index, contour in enumerate(contours, start=1):
            rgba, _ = rectify_tile(
                image,
                contour,
                side=source_side,
                median_panel_w=median_panel_w,
                median_panel_h=median_panel_h,
            )
            side = source_side
            counts[side] += 1
            filename = f"{side}_{counts[side]:02d}_{image_path.stem}_{source_index:02d}.png"
            output = args.out / side / filename
            imwrite(output, rgba)
            sheet_items.append((filename.replace(".png", ""), rgba))
            records.append(
                {
                    "side": side,
                    "sequence": counts[side],
                    "source": image_path.name,
                    "source_index": source_index,
                    "file": str(output),
                }
            )
        print(f"{image_path.name}: detected {len(contours)}")

    with (args.out / "manifest.csv").open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=records[0].keys())
        writer.writeheader()
        writer.writerows(records)
    imwrite(args.out / "contact_sheet.jpg", make_contact_sheet(sheet_items))
    print(f"total={len(records)} red={counts['red']} blue={counts['blue']} unknown={counts['unknown']}")


if __name__ == "__main__":
    main()
