// GRAVITY の AgentSDK のニセモノ（ブラウザ用・同じオリジンのタブ同士を BroadcastChannel でつなぐ）
// page.addInitScript で注入し、window.__gvInstall({uid, name}) を呼ぶ
window.__gvInstall = function (me) {
  var bc = new BroadcastChannel('gv-bus');
  var handler = null;
  var room = sessionStorage.getItem('gv-room') || null; // GRAVITY は再読み込みしても部屋に残っている想定
  function reg() { try { return JSON.parse(localStorage.getItem('gv-rooms') || '{}'); } catch (e) { return {}; } }
  function save(r) { localStorage.setItem('gv-rooms', JSON.stringify(r)); }
  function deliver(ev) { if (handler && ev.room === room) setTimeout(function () { handler({ type: ev.type, data: ev.data }); }, 5); }
  bc.onmessage = function (e) { deliver(e.data); };
  function post(type, data) { var ev = { room: room, type: type, data: data }; bc.postMessage(ev); deliver(ev); }
  function setRoom(id) { room = id; if (id) sessionStorage.setItem('gv-room', id); else sessionStorage.removeItem('gv-room'); }
  window.AgentSDK = {
    user: { getMyUserInfo: function () { return Promise.resolve({ errno: 0, data: { user_id: me.uid, name: me.name } }); } },
    room: {
      create: function (o) {
        var r = reg(); var id = String(100000 + Math.floor(Math.random() * 899999));
        r[id] = { members: [me.uid], max: o.max_players, pub: o.room_permission === 0 }; save(r); setRoom(id);
        return Promise.resolve({ errno: 0, data: { room_id: id } });
      },
      join: function (o) {
        var r = reg(); var x = r[o.room_id];
        if (!x) return Promise.resolve({ errno: 404, errmsg: 'no room' });
        if (x.members.indexOf(me.uid) < 0) {
          if (x.members.length >= x.max) return Promise.resolve({ errno: 1, errmsg: 'full' });
          x.members.push(me.uid); save(r);
        }
        setRoom(String(o.room_id)); post('aitools_game_joinroom', { user_id: me.uid });
        return Promise.resolve({ errno: 0, data: { room_id: o.room_id } });
      },
      exit: function () {
        var r = reg(); var x = room && r[room];
        if (x) { x.members = x.members.filter(function (u) { return u !== me.uid; }); if (!x.members.length) delete r[room]; save(r); }
        post('aitools_game_exitroom', { user_id: me.uid }); setRoom(null);
        return Promise.resolve({ errno: 0 });
      },
      sendMessage: function (o) { if (room) post('aitools_game_sendmsg', { user_id: me.uid, msg_data: o.message }); return Promise.resolve({ errno: 0 }); },
      receiveMessage: function (fn) { handler = fn; },
      getPublicRoomList: function () {
        var r = reg();
        var list = Object.keys(r).filter(function (k) { return r[k].pub; }).map(function (k) { return { room_id: k, gamer_num: r[k].members.length, max_players: r[k].max }; });
        return Promise.resolve({ errno: 0, data: { list: list } });
      },
      getRoomId: function () { return Promise.resolve({ errno: 0, data: { room_id: room } }); }
    }
  };
};
