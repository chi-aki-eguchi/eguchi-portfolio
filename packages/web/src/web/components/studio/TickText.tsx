import { useState } from "react";

/**
 * 文の中の数が変わったとき、新しい数だけが下から静かに上がってくる（フィルムカメラの枚数計のように）。
 * オーナーの「可愛さ」の例「数値の入れ替わり」（docs/specs/admin-renewal-goal.md。2026-12-10）。
 * 初めて出たときは動かさない。文の字（textContent）は数を包まないときと同じ。
 * 動きは studio.css の st-tick（動きを減らす設定では濃さだけ）。
 */
export function TickText({ text, n }: { text: string; n: number }) {
  // 前の数を覚えておき、変わった回数を鍵にする（鍵が変わると数の箱が作り直され、動きが1回だけ走る）。
  const [seen, setSeen] = useState({ n, turn: 0 });
  if (seen.n !== n) setSeen({ n, turn: seen.turn + 1 });
  const digits = String(n);
  const at = text.indexOf(digits);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span key={seen.turn} className={seen.turn > 0 ? "st-tick" : undefined}>
        {digits}
      </span>
      {text.slice(at + digits.length)}
    </>
  );
}
