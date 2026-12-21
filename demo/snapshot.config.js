/**
 * What `npm run build:demo -- --snapshot` copies out of the local data directory,
 * and what it hides on the way. The demo is published, so anything that identifies
 * the account the browser was signed in to is removed here:
 *   - query strings are dropped from every URL (they carry session tokens);
 *   - account ids and the names of other people are replaced in all text;
 *   - the matching regions of the screenshots are blurred.
 */
module.exports = {
  sessionId: 's_mxwyzd5i0d8111',

  /**
   * The address the demo presents as the one that was entered (launch form, session
   * header, memory). The run was started on https://www.douyin.com/jingxuan, the page
   * the site root lands on; the URLs of the recorded steps are left as they were.
   */
  entryUrl: 'https://www.douyin.com/',

  /** Query parameters that are part of the page identity and safe to keep. */
  keepQuery: ['modal_id', 'recommend', 'showTab', 'from_tab_name'],

  /** Applied in order to every string in the session, the events and the memory. */
  replace: [
    [/56183794251/g, '56*********'],
    [/加下 fsiaonma[^"\\]*/g, '（个人简介已隐去）'],
    [/人字拖爱豆/g, '用户 A'],
    [/郭子旭/g, '用户 B'],
    [/土豆间世/g, '用户 C'],
    [/AI前端提薪小妮/g, '用户 D'],
    [/"嘿嘿"/g, '"用户 E"'],
    [/可乐😐/g, '用户 F'],
    [/法医👁️?闻/gu, '用户 G'],
    [/架构师聊项目/g, '某主播'],
  ],

  /** Screenshot regions to blur, as [x, y, width, height] in page pixels. */
  blur: [
    // the signed-in avatar in the top bar
    // (absent on the signed-out first screen, the blank page and the full-screen player)
    { files: /^(?!(st1|st7|st10|st2|st3|st3_before|st4|st5|st6|st6_before|st9|rp1_2|rp2_2|rp3_2)\.jpg$).*/, rects: [[1224, 6, 44, 44]] },
    // profile page: account header and the private "liked" list
    { files: /^(st12|st13_before|st13|st14)\.jpg$/, rects: [[180, 66, 780, 178], [180, 340, 1090, 460]] },
    // the promo dialog on top of the profile page stays readable
    { files: /^(st13|st14)\.jpg$/, keep: [[500, 260, 280, 280]] },
    // following page: the list of followed accounts and the live streamer
    { files: /^(st16|st17_before|st17|st18_before|st18|st19_before|st19)\.jpg$/, rects: [[160, 140, 205, 660], [520, 100, 170, 170], [376, 684, 300, 64]] },
    // notification panel: who liked / followed
    { files: /^(st17|st18_before)\.jpg$/, rects: [[934, 178, 312, 180]] },
    // the download dialog on top of the following page stays readable
    { files: /^st19\.jpg$/, keep: [[262, 188, 756, 424]] },
  ],
};
