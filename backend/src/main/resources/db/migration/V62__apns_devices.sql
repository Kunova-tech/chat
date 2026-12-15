-- iPhone App 的推送（ADR-0031）：每台 iPhone 两个 token，apns（新消息、已读、取消来电）和 apns_voip（只有来电）。
-- sandbox：开发版 App（Xcode 直接装的）的 token 只能发到苹果的测试服务器；TestFlight 版是 false。
ALTER TABLE native_push_devices DROP CONSTRAINT native_push_devices_provider_check;
ALTER TABLE native_push_devices
    ADD CONSTRAINT native_push_devices_provider_check CHECK (provider IN ('fcm', 'hms', 'apns', 'apns_voip'));
ALTER TABLE native_push_devices ADD COLUMN sandbox boolean NOT NULL DEFAULT false;
