const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));

const QUESTIONS = [
  { q: 'ما هي عاصمة مصر؟', options: ['القاهرة', 'الإسكندرية', 'الجيزة', 'أسوان'], answer: 0 },
  { q: 'كم عدد أيام الأسبوع؟', options: ['خمسة', 'ستة', 'سبعة', 'ثمانية'], answer: 2 },
  { q: 'ما هو أكبر كوكب في المجموعة الشمسية؟', options: ['الأرض', 'المشتري', 'المريخ', 'زحل'], answer: 1 },
  { q: 'ما هو أطول نهر في أفريقيا؟', options: ['الكونغو', 'النيجر', 'النيل', 'الزامبيزي'], answer: 2 },
  { q: 'كم عدد ألوان قوس قزح؟', options: ['خمسة', 'ستة', 'سبعة', 'تسعة'], answer: 2 },
  { q: 'ما هي أكبر دولة في العالم مساحة؟', options: ['الصين', 'كندا', 'روسيا', 'أمريكا'], answer: 2 },
  { q: 'من هو مخترع المصباح الكهربائي؟', options: ['إديسون', 'نيوتن', 'تسلا', 'أينشتاين'], answer: 0 },
  { q: 'ما هو الحيوان المعروف بملك الغابة؟', options: ['النمر', 'الأسد', 'الفيل', 'الذئب'], answer: 1 },
  { q: 'في أي قارة تقع مصر؟', options: ['آسيا', 'أوروبا', 'أفريقيا', 'أمريكا'], answer: 2 },
  { q: 'كم عدد لاعبي فريق كرة القدم داخل الملعب؟', options: ['العشرة', 'الأحد عشر', 'التسعة', 'الاثنا عشر'], answer: 1 }
];

const ZONES = ['head', 'belly', 'leg'];
const WIN_SCORE = 5;
const rooms = {};

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do {
    c = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms[c]);
  return c;
}

function publicState(room) {
  return {
    players: room.players.map(p => ({ id: p.id, name: p.name, score: p.score }))
  };
}

function startRound(code) {
  const room = rooms[code];
  if (!room) return;
  room.round = {
    qIndex: Math.floor(Math.random() * QUESTIONS.length),
    wrong: new Set(),
    winner: null,
    attack: null,
    defense: {},
    done: false
  };
  const Q = QUESTIONS[room.round.qIndex];
  io.to(code).emit('question', { q: Q.q, options: Q.options, ...publicState(room) });
}

function resolveIfReady(code) {
  const room = rooms[code];
  const r = room.round;
  if (!r || r.done || !r.winner || !r.attack) return;
  const defender = room.players.find(p => p.id !== r.winner);
  if (!r.defense[defender.id]) return;
  r.done = true;
  const attacker = room.players.find(p => p.id === r.winner);
  const defZone = r.defense[defender.id];
  const hit = defZone !== r.attack;
  if (hit) attacker.score += 1;
  io.to(code).emit('result', {
    attackerName: attacker.name,
    defenderName: defender.name,
    attackZone: r.attack,
    defendZone: defZone,
    hit,
    ...publicState(room)
  });
  if (attacker.score >= WIN_SCORE) {
    io.to(code).emit('gameover', { winnerName: attacker.name, ...publicState(room) });
    return;
  }
  setTimeout(() => startRound(code), 4000);
}
io.on('connection', (socket) => {
  socket.on('createRoom', (name, cb) => {
    const code = makeCode();
    rooms[code] = { players: [{ id: socket.id, name: String(name).slice(0, 20), score: 0 }], round: null };
    socket.join(code);
    socket.data.code = code;
    cb({ ok: true, code });
  });

  socket.on('joinRoom', ({ name, code }, cb) => {
    code = String(code || '').toUpperCase();
    const room = rooms[code];
    if (!room) return cb({ ok: false, error: 'الغرفة مش موجودة' });
    if (room.players.length >= 2) return cb({ ok: false, error: 'الغرفة مليانة' });
    room.players.push({ id: socket.id, name: String(name).slice(0, 20), score: 0 });
    socket.join(code);
    socket.data.code = code;
    cb({ ok: true, code });
    io.to(code).emit('players', publicState(room));
    startRound(code);
  });

  socket.on('answer', (index) => {
    const room = rooms[socket.data.code];
    if (!room || !room.round) return;
    const r = room.round;
    if (r.winner || r.done || r.wrong.has(socket.id)) return;
    const Q = QUESTIONS[r.qIndex];
    if (index === Q.answer) {
      r.winner = socket.id;
      io.to(socket.data.code).emit('winner', { winnerId: socket.id });
    } else {
      r.wrong.add(socket.id);
      socket.emit('wrong');
      if (r.wrong.size >= 2) {
        r.done = true;
        io.to(socket.data.code).emit('noWinner');
        setTimeout(() => startRound(socket.data.code), 2500);
      }
    }
  });

  socket.on('attack', (zone) => {
    const room = rooms[socket.data.code];
    if (!room || !room.round || !ZONES.includes(zone)) return;
    const r = room.round;
    if (r.winner !== socket.id || r.attack) return;
    r.attack = zone;
    resolveIfReady(socket.data.code);
  });

  socket.on('defend', (zone) => {
    const room = rooms[socket.data.code];
    if (!room || !room.round || !ZONES.includes(zone)) return;
    const r = room.round;
    if (!r.winner || r.winner === socket.id || r.defense[socket.id]) return;
    r.defense[socket.id] = zone;
    resolveIfReady(socket.data.code);
  });

  socket.on('disconnect', () => {
    const code = socket.data.code;
    const room = rooms[code];
    if (!room) return;
    io.to(code).emit('opponentLeft');
    delete rooms[code];
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Server on ' + PORT));
