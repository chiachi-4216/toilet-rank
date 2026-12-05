// 示範模式用的假資料（config.js 沒填 Supabase 時才會用到）
const T = (id, name, category, lat, lng, extra = {}) => ({
  id, name, category, lat, lng, source: 'moenv', status: 'active', city: '高雄市',
  official_grade: null, floor: null, needs_purchase: null, address: '', ...extra,
});

export const demoToilets = [
  T(1, '漢神巨蛋 B1 女廁', 'mall', 22.6697, 120.3022, { floor: 'B1', needs_purchase: false, source: 'user', address: '高雄市左營區博愛二路777號' }),
  T(2, '夢時代 7F 景觀廁所', 'mall', 22.5952, 120.3069, { floor: '7F', needs_purchase: false, source: 'user', address: '高雄市前鎮區中華五路789號' }),
  T(3, '高雄萬豪酒店 大廳廁所', 'hotel', 22.6672, 120.3040, { floor: '1F', needs_purchase: false, source: 'user', address: '高雄市鼓山區龍德新路222號' }),
  T(4, '巨蛋捷運站 2號出口', 'station', 22.6665, 120.3027, { official_grade: '特優級', address: '高雄市左營區' }),
  T(5, '凹子底森林公園公廁', 'park', 22.6600, 120.3018, { official_grade: '特優級', address: '高雄市左營區' }),
  T(6, '博愛路某加油站', 'gas', 22.6640, 120.3060, { official_grade: '優等級' }),
  T(7, '新光三越左營店 5F', 'mall', 22.6870, 120.3075, { floor: '5F', needs_purchase: false, source: 'user' }),
  T(8, '高雄車站 B1 東側', 'station', 22.6390, 120.3020, { official_grade: '特優級' }),
  T(9, '美術館園區公廁', 'park', 22.6563, 120.2870, { official_grade: '特優級' }),
  T(10, '某商旅 大廳', 'hotel', 22.6620, 120.2990, { floor: '1F', needs_purchase: true, source: 'user', status: 'pending' }),
  T(11, '瑞豐夜市旁公廁', 'mall', 22.6655, 120.2995, { official_grade: '特優級' }),
  T(12, '中華路橋下公廁', 'other', 22.6580, 120.3065, { official_grade: '優等級' }),
  T(13, '台北101 4F', 'mall', 25.0339, 121.5645, { floor: '4F', needs_purchase: false, source: 'user', city: '臺北市' }),
  T(14, '晶華酒店 大廳', 'hotel', 25.0537, 121.5243, { floor: 'B1', source: 'user', city: '臺北市' }),
  T(15, '台北車站 一樓', 'station', 25.0478, 121.5170, { official_grade: '特優級', city: '臺北市' }),
];

const names = ['小廢柴', '拉肚子戰士', '蹲坑哲學家', '馬桶評論家', '衛生紙收藏家', '路過的', '急急如律令'];
const comments = {
  5: ['跟飯店一樣香，我想住在這', '免治溫座＋音樂，完全不想出來', '乾淨到可以在裡面吃便當（不要）'],
  4: ['很乾淨，人有點多要排', '有衛生紙，加分', '隔音不錯，安心'],
  3: ['普通，能用', '洗手台水很小', '還行，但沒有掛勾'],
  2: ['味道有點重', '衛生紙沒了，靠自己', '門鎖怪怪的'],
  1: ['官方說特優？？？', '我憋回家了', '地上是溼的，不想知道是什麼'],
};
// toilet id → 分數陣列
const plan = {
  1: [5,5,4,5,5,4,5], 2: [5,4,5,5,4], 3: [5,5,5,4], 4: [3,2,3,4], 5: [2,1,2,2,3],
  6: [3,3], 7: [4,4,5,4], 8: [2,2,1,3], 9: [4,3,4], 10: [5,4], 11: [1,2,1,1],
  12: [], 13: [5,5,4,5], 14: [5,5,5], 15: [3,2,3],
};
let rid = 1;
export const demoRatings = [];
for (const [tid, scores] of Object.entries(plan)) {
  scores.forEach((s, i) => {
    demoRatings.push({
      id: rid++, toilet_id: +tid, user_id: 'demo-' + i, nickname: names[(i + +tid) % names.length],
      overall: s, clean: s, smell: Math.max(1, s - (i % 2)), privacy: s,
      has_paper: s >= 3 || i % 3 === 0, has_bidet: s >= 4 && ['mall', 'hotel'].includes(demoToilets[tid - 1].category),
      needs_purchase: demoToilets[tid - 1].needs_purchase ?? false,
      comment: comments[s][(i + +tid) % 3], photo_url: null,
      created_at: new Date(Date.now() - (i * 3 + +tid) * 86400000).toISOString(),
    });
  });
}
