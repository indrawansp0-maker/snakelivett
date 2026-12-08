// Pure JavaScript TikTok Live Webcast Protobuf Decoder (Zero native dependencies)
const zlib = require('zlib');

function readVarint(buf, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.length) {
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, next: pos };
    }
    shift += 7n;
    if (shift > 70n) break;
  }
  return { value: result, next: buf.length };
}

function parseFields(buf) {
  const fields = [];
  let pos = 0;
  const len = buf.length;
  while (pos < len) {
    const tagRes = readVarint(buf, pos);
    pos = tagRes.next;
    const tagNum = Number(tagRes.value);
    const fieldNumber = tagNum >>> 3;
    const wireType = tagNum & 0x7;
    if (fieldNumber <= 0) break;

    if (wireType === 0) {
      const valRes = readVarint(buf, pos);
      pos = valRes.next;
      fields.push({ field: fieldNumber, wireType, value: valRes.value });
    } else if (wireType === 1) {
      if (pos + 8 > len) break;
      const slice = buf.subarray(pos, pos + 8);
      pos += 8;
      fields.push({ field: fieldNumber, wireType, value: slice });
    } else if (wireType === 2) {
      const lenRes = readVarint(buf, pos);
      pos = lenRes.next;
      const byteLen = Number(lenRes.value);
      if (byteLen < 0 || pos + byteLen > len) break;
      const slice = buf.subarray(pos, pos + byteLen);
      pos += byteLen;
      fields.push({ field: fieldNumber, wireType, value: slice });
    } else if (wireType === 5) {
      if (pos + 4 > len) break;
      const slice = buf.subarray(pos, pos + 4);
      pos += 4;
      fields.push({ field: fieldNumber, wireType, value: slice });
    } else {
      break;
    }
  }
  return fields;
}

function toUtf8(buf) {
  if (!buf) return '';
  return Buffer.isBuffer(buf) ? buf.toString('utf8') : Buffer.from(buf).toString('utf8');
}

function toSafeNum(val) {
  if (typeof val === 'bigint') {
    const n = Number(val);
    return Number.isSafeInteger(n) ? n : Number(val & 0x1fffffffffffffn);
  }
  return Number(val || 0);
}

function isGzip(buf) {
  return buf && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

function decodeCommonMsgId(buf) {
  for (const f of parseFields(buf)) {
    if (f.field === 2 && f.wireType === 0) {
      return f.value.toString();
    }
  }
  return '';
}

function decodeUser(buf) {
  const user = { userId: '', nickname: '', uniqueId: '' };
  for (const f of parseFields(buf)) {
    if (f.field === 1 && f.wireType === 0) {
      user.userId = f.value.toString();
    } else if (f.field === 3 && f.wireType === 2) {
      user.nickname = toUtf8(f.value);
    } else if (f.field === 38 && f.wireType === 2) {
      user.uniqueId = toUtf8(f.value);
    }
  }
  return user;
}

function decodeGiftStruct(buf) {
  const info = { id: 0, name: '', describe: '', type: null, diamondCount: 0, iconUrl: '' };
  for (const f of parseFields(buf)) {
    if (f.field === 1 && f.wireType === 2 && !info.iconUrl) {
      for (const imgF of parseFields(f.value)) {
        if (imgF.field === 1 && imgF.wireType === 2) {
          info.iconUrl = toUtf8(imgF.value);
          break;
        }
      }
    } else if (f.field === 2 && f.wireType === 2) {
      info.describe = toUtf8(f.value);
    } else if (f.field === 5 && f.wireType === 0) {
      info.id = toSafeNum(f.value);
    } else if (f.field === 11 && f.wireType === 0) {
      info.type = toSafeNum(f.value);
    } else if (f.field === 12 && f.wireType === 0) {
      info.diamondCount = toSafeNum(f.value);
    } else if (f.field === 16 && f.wireType === 2) {
      info.name = toUtf8(f.value);
    }
  }
  return info;
}

function decodeGiftMessage(buf) {
  const msg = {
    commonMsgId: '',
    giftId: 0,
    repeatCount: 1,
    comboCount: 0,
    repeatEnd: false,
    groupId: '',
    user: { userId: '', nickname: '', uniqueId: '' },
    giftDetails: null
  };
  for (const f of parseFields(buf)) {
    if (f.field === 1 && f.wireType === 2) {
      msg.commonMsgId = decodeCommonMsgId(f.value);
    } else if (f.field === 2 && f.wireType === 0) {
      msg.giftId = toSafeNum(f.value);
    } else if (f.field === 5 && f.wireType === 0) {
      msg.repeatCount = Math.max(1, toSafeNum(f.value));
    } else if (f.field === 6 && f.wireType === 0) {
      msg.comboCount = toSafeNum(f.value);
    } else if (f.field === 7 && f.wireType === 2) {
      msg.user = decodeUser(f.value);
    } else if (f.field === 9 && f.wireType === 0) {
      msg.repeatEnd = toSafeNum(f.value) !== 0;
    } else if (f.field === 11 && f.wireType === 0) {
      msg.groupId = f.value.toString();
    } else if (f.field === 15 && f.wireType === 2) {
      msg.giftDetails = decodeGiftStruct(f.value);
    }
  }
  if (!msg.giftId && msg.giftDetails && msg.giftDetails.id) {
    msg.giftId = msg.giftDetails.id;
  }
  if (msg.comboCount > msg.repeatCount) {
    msg.repeatCount = msg.comboCount;
  }
  return msg;
}

function decodeChatMessage(buf) {
  const msg = { commonMsgId: '', user: { userId: '', nickname: '', uniqueId: '' }, comment: '' };
  for (const f of parseFields(buf)) {
    if (f.field === 1 && f.wireType === 2) {
      msg.commonMsgId = decodeCommonMsgId(f.value);
    } else if (f.field === 2 && f.wireType === 2) {
      msg.user = decodeUser(f.value);
    } else if (f.field === 3 && f.wireType === 2) {
      msg.comment = toUtf8(f.value);
    }
  }
  return msg;
}

function decodeMemberMessage(buf) {
  const msg = { commonMsgId: '', user: { userId: '', nickname: '', uniqueId: '' }, memberCount: 0 };
  for (const f of parseFields(buf)) {
    if (f.field === 1 && f.wireType === 2) {
      msg.commonMsgId = decodeCommonMsgId(f.value);
    } else if (f.field === 2 && f.wireType === 2) {
      msg.user = decodeUser(f.value);
    } else if (f.field === 3 && f.wireType === 0) {
      msg.memberCount = toSafeNum(f.value);
    }
  }
  return msg;
}

function decodeRoomUserSeqMessage(buf) {
  let viewerCount = 0;
  for (const f of parseFields(buf)) {
    if (f.field === 3 && f.wireType === 0) {
      viewerCount = toSafeNum(f.value);
    }
  }
  return { viewerCount };
}

function decodeLikeMessage(buf) {
  const msg = { commonMsgId: '', likeCount: 1, totalLikeCount: 0, user: { userId: '', nickname: '', uniqueId: '' } };
  for (const f of parseFields(buf)) {
    if (f.field === 1 && f.wireType === 2) {
      msg.commonMsgId = decodeCommonMsgId(f.value);
    } else if (f.field === 2 && f.wireType === 0) {
      msg.likeCount = toSafeNum(f.value);
    } else if (f.field === 3 && f.wireType === 0) {
      msg.totalLikeCount = toSafeNum(f.value);
    } else if (f.field === 5 && f.wireType === 2) {
      msg.user = decodeUser(f.value);
    }
  }
  return msg;
}

function decodeControlMessage(buf) {
  let action = 0;
  for (const f of parseFields(buf)) {
    if (f.field === 2 && f.wireType === 0) {
      action = toSafeNum(f.value);
    }
  }
  return { action };
}

function decodeWebcastResponse(rawBuf) {
  const events = [];
  if (!rawBuf || rawBuf.length === 0) return events;

  let buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
  if (isGzip(buf)) {
    try {
      buf = zlib.gunzipSync(buf);
    } catch (_) {
      return events;
    }
  }

  for (const f of parseFields(buf)) {
    if (f.field !== 1 || f.wireType !== 2) continue;
    let method = '';
    let payload = null;
    let msgId = '';

    for (const mf of parseFields(f.value)) {
      if (mf.field === 1 && mf.wireType === 2) {
        method = toUtf8(mf.value);
      } else if (mf.field === 2 && mf.wireType === 2) {
        payload = mf.value;
      } else if (mf.field === 3 && mf.wireType === 0) {
        msgId = mf.value.toString();
      }
    }

    if (!method || !payload) continue;

    if (method === 'WebcastGiftMessage') {
      const data = decodeGiftMessage(payload);
      events.push({ type: 'gift', msgId: msgId || data.commonMsgId, data });
    } else if (method === 'WebcastChatMessage') {
      const data = decodeChatMessage(payload);
      events.push({ type: 'chat', msgId: msgId || data.commonMsgId, data });
    } else if (method === 'WebcastMemberMessage') {
      const data = decodeMemberMessage(payload);
      events.push({ type: 'member', msgId: msgId || data.commonMsgId, data });
    } else if (method === 'WebcastRoomUserSeqMessage') {
      events.push({ type: 'roomUser', msgId, data: decodeRoomUserSeqMessage(payload) });
    } else if (method === 'WebcastLikeMessage') {
      const data = decodeLikeMessage(payload);
      events.push({ type: 'like', msgId: msgId || data.commonMsgId, data });
    } else if (method === 'WebcastControlMessage') {
      events.push({ type: 'control', msgId, data: decodeControlMessage(payload) });
    }
  }

  return events;
}

function decodePushFrame(rawBuf) {
  if (!rawBuf || rawBuf.length === 0) return [];
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);

  let payloadEncoding = '';
  let payloadType = '';
  let payload = null;
  let compressType = '';

  for (const f of parseFields(buf)) {
    if (f.field === 5 && f.wireType === 2) {
      let hk = '';
      let hv = '';
      for (const hf of parseFields(f.value)) {
        if (hf.field === 1 && hf.wireType === 2) hk = toUtf8(hf.value);
        else if (hf.field === 2 && hf.wireType === 2) hv = toUtf8(hf.value);
      }
      if (hk.toLowerCase() === 'compress_type') {
        compressType = hv.toLowerCase();
      }
    } else if (f.field === 6 && f.wireType === 2) {
      payloadEncoding = toUtf8(f.value).toLowerCase();
    } else if (f.field === 7 && f.wireType === 2) {
      payloadType = toUtf8(f.value).toLowerCase();
    } else if (f.field === 8 && f.wireType === 2) {
      payload = f.value;
    }
  }

  if (!payload || payload.length === 0) return [];
  if (payloadType && payloadType !== 'msg' && payloadType !== 'im_message') {
    if (!compressType && !isGzip(payload)) return [];
  }

  let dataBuf = payload;
  if (compressType === 'gzip' || payloadEncoding === 'gzip' || isGzip(dataBuf)) {
    try {
      dataBuf = zlib.gunzipSync(dataBuf);
    } catch (_) {
      return [];
    }
  } else if (compressType === 'br' || payloadEncoding === 'br') {
    try {
      dataBuf = zlib.brotliDecompressSync(dataBuf);
    } catch (_) {
      return [];
    }
  }

  return decodeWebcastResponse(dataBuf);
}

module.exports = {
  decodePushFrame,
  decodeWebcastResponse
};
