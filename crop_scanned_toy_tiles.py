from __future__ import annotations

import argparse
import csv
from pathlib import Path

import cv2
import numpy as np


CANVAS_W = 640
CANVAS_H = 760
TARGET_H = 700


def read_image(path: Path) -> np.ndarray:
    image = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise RuntimeError(f"无法读取：{path}")
    return image


def write_image(path: Path, image: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ok, data = cv2.imencode(path.suffix or ".png", image)
    if not ok:
        raise RuntimeError(f"无法写入：{path}")
    data.tofile(path)


def foreground_mask(image: np.ndarray) -> np.ndarray:
    minimum = image.min(axis=2)
    maximum = image.max(axis=2)
    chroma = maximum - minimum
    mask = ((minimum < 220) | (chroma > 25)).astype(np.uint8) * 255
    mask = cv2.morphologyEx(
        mask,
        cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (19, 19)),
    )
    mask = cv2.morphologyEx(
        mask,
        cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)),
    )
    return mask


def candidate_boxes(image: np.ndarray) -> list[tuple[int, int, int, int]]:
    mask = foreground_mask(image)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        area = cv2.contourArea(contour)
        if area > 12000 and w > 140 and h > 230 and 0.33 < w / h < 1.25:
            boxes.append((x, y, w, h))

    normal_heights = [h for _, _, _, h in boxes if h < image.shape[0] * 0.70]
    median_h = float(np.median(normal_heights))
    result = []
    for x, y, w, h in boxes:
        if h <= median_h * 1.45:
            result.append((x, y, w, h))
            continue

        # Two vertically aligned pieces may touch in thresholding. Split the tall
        # component at the whitespace between the two scan rows.
        center = image.shape[0] // 2
        overlap = max(20, int(median_h * 0.08))
        for sy0, sy1 in ((y, min(y + h, center + overlap)), (max(y, center - overlap), y + h)):
            region = mask[sy0:sy1, x : x + w]
            sub_contours, _ = cv2.findContours(
                region, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
            )
            valid = [
                contour
                for contour in sub_contours
                if cv2.contourArea(contour) > 12000
            ]
            if not valid:
                continue
            best = max(valid, key=cv2.contourArea)
            sx, sy, sw, sh = cv2.boundingRect(best)
            result.append((x + sx, sy0 + sy, sw, sh))

    # Two scan rows; preserve left-to-right physical order within each row.
    result.sort(key=lambda box: box[1] + box[3] / 2)
    row_threshold = median_h * 0.55
    rows: list[list[tuple[int, int, int, int]]] = []
    for box in result:
        cy = box[1] + box[3] / 2
        if not rows:
            rows.append([box])
            continue
        row_cy = np.mean([item[1] + item[3] / 2 for item in rows[-1]])
        if abs(cy - row_cy) > row_threshold:
            rows.append([box])
        else:
            rows[-1].append(box)
    ordered = []
    for row in rows:
        ordered.extend(sorted(row, key=lambda box: box[0]))
    return ordered


def extract_tile(
    image: np.ndarray, box: tuple[int, int, int, int]
) -> np.ndarray:
    x, y, w, h = box
    margin = 8
    x0 = max(0, x - margin)
    y0 = max(0, y - margin)
    x1 = min(image.shape[1], x + w + margin)
    y1 = min(image.shape[0], y + h + margin)
    crop = image[y0:y1, x0:x1].copy()

    raw = foreground_mask(crop)
    contours, _ = cv2.findContours(raw, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    center = (crop.shape[1] / 2, crop.shape[0] / 2)
    valid = [
        contour
        for contour in contours
        if cv2.pointPolygonTest(contour, center, False) >= 0
    ]
    if not valid:
        valid = contours
    best = max(valid, key=cv2.contourArea)
    alpha = np.zeros(crop.shape[:2], np.uint8)
    cv2.drawContours(alpha, [best], -1, 255, cv2.FILLED)
    alpha = cv2.morphologyEx(
        alpha,
        cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)),
    )
    alpha = cv2.GaussianBlur(alpha, (0, 0), 0.55)

    points = cv2.findNonZero((alpha > 16).astype(np.uint8))
    tx, ty, tw, th = cv2.boundingRect(points)
    crop = crop[ty : ty + th, tx : tx + tw]
    alpha = alpha[ty : ty + th, tx : tx + tw]

    # Uniform scaling only: no perspective transform and no independent X/Y stretch.
    scale = min(TARGET_H / th, (CANVAS_W - 32) / tw)
    nw = max(1, int(round(tw * scale)))
    nh = max(1, int(round(th * scale)))
    crop = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_LANCZOS4)
    alpha = cv2.resize(alpha, (nw, nh), interpolation=cv2.INTER_LINEAR)

    rgba = np.zeros((CANVAS_H, CANVAS_W, 4), np.uint8)
    ox = (CANVAS_W - nw) // 2
    oy = (CANVAS_H - nh) // 2
    rgba[oy : oy + nh, ox : ox + nw, :3] = crop
    rgba[oy : oy + nh, ox : ox + nw, 3] = alpha
    return rgba


def contact_sheet(items: list[tuple[str, np.ndarray]]) -> np.ndarray:
    thumb_w, thumb_h = 180, 220
    columns = 9
    rows = (len(items) + columns - 1) // columns
    sheet = np.full((rows * 255 + 16, columns * thumb_w + 16, 3), 238, np.uint8)
    for index, (name, rgba) in enumerate(items):
        row, column = divmod(index, columns)
        thumb = cv2.resize(rgba, (160, 190), interpolation=cv2.INTER_AREA)
        alpha = thumb[:, :, 3:4].astype(np.float32) / 255.0
        composed = (
            thumb[:, :, :3].astype(np.float32) * alpha
            + np.full_like(thumb[:, :, :3], 225).astype(np.float32) * (1 - alpha)
        ).astype(np.uint8)
        x = column * thumb_w + 10
        y = row * 255 + 10
        sheet[y : y + 190, x : x + 160] = composed
        cv2.putText(
            sheet,
            name,
            (x, y + 212),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.42,
            (35, 35, 35),
            1,
            cv2.LINE_AA,
        )
    return sheet


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "inputs",
        nargs="+",
        help="Use side:path, for example blue:C:\\scan.jpg",
    )
    args = parser.parse_args()

    counts = {"red": 0, "blue": 0}
    records = []
    previews = []
    expected_total = 0

    for specification in args.inputs:
        side, raw_path = specification.split(":", 1)
        path = Path(raw_path)
        image = read_image(path)
        boxes = candidate_boxes(image)
        expected_total += len(boxes)
        print(f"{path.name}: {len(boxes)}")
        for source_index, box in enumerate(boxes, start=1):
            counts[side] += 1
            filename = f"{side}_{counts[side]:02d}_{path.stem}_{source_index:02d}.png"
            tile = extract_tile(image, box)
            destination = args.out / side / filename
            write_image(destination, tile)
            previews.append((filename[:-4], tile))
            records.append(
                {
                    "side": side,
                    "sequence": counts[side],
                    "source": path.name,
                    "source_index": source_index,
                    "file": str(destination),
                }
            )

    if counts != {"red": 27, "blue": 27}:
        raise RuntimeError(f"数量校验失败：{counts}")

    with (args.out / "manifest.csv").open("w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=records[0].keys())
        writer.writeheader()
        writer.writerows(records)
    write_image(args.out / "contact_sheet.jpg", contact_sheet(previews))
    print(f"total={expected_total} red={counts['red']} blue={counts['blue']}")


if __name__ == "__main__":
    main()
