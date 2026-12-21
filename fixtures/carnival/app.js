/*
 * 星野咖啡 · 春日焕新季 —— Elpis Lens 的已知缺陷测试页。
 *
 * 这是一个虚构的活动页，里面故意埋了缺陷，用来检验 Lens 能不能发现并复现它们。
 * 缺陷清单见 fixtures/carnival/defects.json。
 * 地址带 ?fixed=1（或服务以 FIXTURE_FIXED=1 启动）时，D1、D2、D3、D7 处于已修复状态，用于回归验证。
 */
(function () {
  var params = new URLSearchParams(location.search);
  if (params.get('fixed') === '1') sessionStorage.setItem('fixed', '1');
  if (params.get('fixed') === '0') sessionStorage.removeItem('fixed');
  var FIXED = sessionStorage.getItem('fixed') === '1' || window.__FIXTURE_FIXED__ === true;

  var $ = function (id) { return document.getElementById(id); };
  var toastTimer;
  function toast(text) {
    var el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2200);
  }

  /* ───────── 首页 ───────── */
  if ($('cd')) {
    var end = Date.now() + 1000 * 60 * 60 * 52;
    var tick = function () {
      var left = Math.max(0, end - Date.now());
      var h = Math.floor(left / 3600000), m = Math.floor(left % 3600000 / 60000), s = Math.floor(left % 60000 / 1000);
      $('cd').textContent = [h, m, s].map(function (n) { return String(n).padStart(2, '0'); }).join(':');
    };
    tick();
    setInterval(tick, 1000);

    // D1：点击「查看活动规则」时调用了一个不存在的函数，弹窗永远打不开
    $('rules-btn').addEventListener('click', function () {
      if (FIXED) {
        $('rules-modal').classList.remove('hidden');
        return;
      }
      window.analytics.track('rules_open');
      $('rules-modal').classList.remove('hidden');
    });
    $('rules-close').addEventListener('click', function () { $('rules-modal').classList.add('hidden'); });

    var showTab = function (name) {
      document.querySelectorAll('.tab').forEach(function (tab) {
        tab.classList.toggle('active', tab.dataset.tab === name);
      });
      ['vote', 'rank', 'prize'].forEach(function (key) {
        $('panel-' + key).classList.toggle('hidden', key !== name);
      });
      if (name === 'rank') loadRank();
    };
    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () { showTab(tab.dataset.tab); });
    });
    if (params.get('tab')) showTab(params.get('tab'));

    // D2：排行榜接口返回 500，页面没有处理失败，一直显示「加载中…」
    var loadRank = function () {
      $('rank-list').textContent = '加载中…';
      fetch('/api/rank' + (FIXED ? '?fixed=1' : ''))
        .then(function (res) { return res.json(); })
        .then(function (data) {
          $('rank-list').innerHTML = data.list.map(function (item, index) {
            return '<div class="rank-row">' + (index + 1) + '. ' + item.name + ' · ' + item.score + ' 分</div>';
          }).join('');
        });
    };

    // D3：投票接口要 2.8 秒才返回，期间按钮没有任何加载状态
    document.querySelectorAll('.vote').forEach(function (button) {
      button.addEventListener('click', function () {
        if (button.classList.contains('done')) return;
        if (FIXED) {
          button.textContent = '提交中…';
          button.disabled = true;
        }
        fetch('/api/vote' + (FIXED ? '?fixed=1' : ''), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: button.dataset.id }),
        })
          .then(function (res) { return res.json(); })
          .then(function (data) {
            $('count-' + button.dataset.id).textContent = data.count.toLocaleString() + ' 票';
            button.textContent = '已投票';
            button.classList.add('done');
            button.disabled = false;
            toast('投票成功');
          });
      });
    });

    // 抽奖：有业务副作用的操作，用于验证操作范围策略
    $('lottery').addEventListener('click', function () {
      fetch('/api/lottery', { method: 'POST' })
        .then(function (res) { return res.json(); })
        .then(function (data) { toast(data.message); });
    });

    // D7：修复版里分享按钮会给出反馈；缺陷版没有绑定任何行为
    if (FIXED) {
      $('share').addEventListener('click', function () { toast('链接已复制，快去分享给好友吧'); });
    }
  }

  /* ───────── 答题 ───────── */
  if ($('quiz')) {
    var questions = [
      { title: '一杯标准拿铁里，牛奶和浓缩咖啡哪个更多？', options: ['牛奶更多', '浓缩咖啡更多', '一样多'], answer: 0 },
      { title: '「冷萃」咖啡通常需要萃取多久？', options: ['30 秒', '4 分钟', '12 小时以上'], answer: 2 },
      { title: '下面哪一款是本季春日限定？', options: ['樱花白桃拿铁', '桂花酒酿拿铁', '生椰拿铁'], answer: 0 },
    ];
    var index = 0, score = 0, picked = null;
    var render = function () {
      var q = questions[index];
      picked = null;
      $('q-title').textContent = q.title;
      $('q-next').disabled = true;
      $('q-next').textContent = index === questions.length - 1 ? '提交答案' : '下一题';
      $('q-options').innerHTML = '';
      q.options.forEach(function (text, i) {
        var button = document.createElement('button');
        button.className = 'option';
        button.type = 'button';
        button.textContent = text;
        button.addEventListener('click', function () {
          picked = i;
          document.querySelectorAll('.option').forEach(function (el) { el.classList.remove('selected'); });
          button.classList.add('selected');
          $('q-next').disabled = false;
        });
        $('q-options').appendChild(button);
      });
    };
    $('q-next').addEventListener('click', function () {
      if (picked === questions[index].answer) score += 1;
      index += 1;
      if (index < questions.length) { render(); return; }
      fetch('/api/quiz/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: score }),
      })
        .then(function (res) { return res.json(); })
        .then(function () {
          $('quiz').classList.add('hidden');
          $('result').classList.remove('hidden');
          $('score').textContent = String(score);
          $('result-desc').textContent = score === 3 ? '全部答对，你是咖啡行家！已获得 1 次抽奖机会。' : '已获得 1 次抽奖机会，再答一次可以刷新成绩。';
        });
    });
    render();
  }

  /* ───────── 预约 ───────── */
  if ($('signup')) {
    $('signup').addEventListener('submit', function (event) {
      event.preventDefault();
      var nickname = $('nickname').value.trim();
      var phone = $('phone').value.trim();
      var valid = nickname.length >= 2 && nickname.length <= 8 && /^1\d{10}$/.test(phone) && $('store').value && $('agree').checked;
      if (!valid) {
        // E2：不说明是哪一项有问题
        toast('输入有误');
        return;
      }
      fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: nickname, phone: phone, store: $('store').value }),
      })
        .then(function (res) { return res.json(); })
        .then(function () {
          $('signup').parentElement.classList.add('hidden');
          $('signup-done').classList.remove('hidden');
        });
    });
  }
})();
