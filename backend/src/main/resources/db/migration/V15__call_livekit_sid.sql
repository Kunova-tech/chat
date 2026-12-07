-- 同一个人换设备、断线重连时，LiveKit 用同一个 identity（用户 id）但给新连接一个新的 sid，
-- 并把旧连接踢掉。webhook 的 left / joined 要按 sid 认是哪一个连接，不然旧连接的 left 会把还在通话的人记成离开。
-- livekit_sid：现在这个连接（或最后离开的那个连接）的 sid；replaced_sid：他在别的设备上再次加入时，被换掉的旧连接的 sid
ALTER TABLE call_participants ADD COLUMN livekit_sid text;
ALTER TABLE call_participants ADD COLUMN replaced_sid text;
