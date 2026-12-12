import { isServiceOwnerSite } from "./service-visibility";

/** Owner's photography brief. Do not turn it into promises on customers' sites. */
export const PHOTOGRAPHY_INQUIRY = {
  title: "人物・アーティスト写真の撮影をご検討の方へ",
  intro: "プロフィール写真、アーティスト写真、ポートレートや作品撮りのご相談は、このフォームからお知らせください。撮りたいイメージがまだ固まっていなくても、写真を使う場面から相談できます。",
  questions: [
    {
      q: "最初の相談には、何を書けばよいですか？",
      a: "写真の用途、希望時期、撮影場所、人数、予算の目安を、分かる範囲でお知らせください。SNS・Web・告知物など、使う予定の媒体もあると相談を進めやすくなります。未定の項目は未定のままで構いません。",
    },
    {
      q: "撮りたい雰囲気をうまく言葉にできません。",
      a: "このサイトで気になった作品のURLや、活動内容が分かるページを添えてください。「自然な表情を残したい」「新しい活動のプロフィールに使いたい」といった、写真を必要とする理由だけでも大丈夫です。",
    },
    {
      q: "料金や納期を知りたいときは？",
      a: "撮影内容、場所、写真の使用範囲、必要な点数、希望納期を添えてご相談ください。衣装・ヘアメイク・スタジオなどが必要な場合も、希望や手配状況をお知らせください。実施できる内容と条件を確認しながら進めます。",
    },
  ],
} as const;

/**
 * 上のよくある質問を英語にしたもの。英語の本（「一冊の写真集」の下書き、shared/volume.ts）だけが使う（2026-12-12。
 * Gemini の校正を見て、命令形と硬い言い回しをやわらげ、3つめを「その撮影の見積もり」の問いにした）。
 * 英語の本には料金を載せない（2026-12-12、オーナー「英語版には料金を載せない」）ので、3つめの答えが見積もりの頼み方になる。
 * 日本語の質問を直したら、こちらも合わせて直す。今の英語の依頼のページ（/en/contact）には出さない
 * （photographyInquiryFor は英語に null のまま。本に切り替えるときに、この英語の質問ごと移る）。
 */
export const PHOTOGRAPHY_QUESTIONS_EN = [
  {
    q: "What should I include in my first message?",
    a: "Whatever you know so far: what the photos are for, when and where you’d like to shoot, the number of people, and a rough budget. It also helps to know where the photos will appear, such as social media, a website, or print. It’s fine if some details aren’t decided yet.",
  },
  {
    q: "I can’t quite put the mood I want into words.",
    a: "You can include a link to any work on this site that caught your eye, or to a page about what you do. Even just telling me why you need the photos is enough, for example “I’d like photos with natural expressions” or “I need a profile photo for a new project.”",
  },
  {
    q: "How can I find out the cost and turnaround for my shoot?",
    a: "Get in touch with the details: what the shoot involves, where it would be, how the photos will be used, how many you need, and your deadline. If the shoot calls for wardrobe, hair and makeup, or a studio, let me know what you have in mind and what’s already arranged. From there, we’ll go over what’s possible and work out the fee, schedule, and other details together.",
  },
] as const;

export function photographyInquiryFor(siteUrl: string | undefined, english = false) {
  return !english && isServiceOwnerSite(siteUrl, undefined) ? PHOTOGRAPHY_INQUIRY : null;
}
