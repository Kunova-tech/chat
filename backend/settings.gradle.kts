plugins {
    // 自动下载 build.gradle.kts 里指定的 JDK 版本（Java 25），本机不用预先安装
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}

rootProject.name = "chat-backend"
