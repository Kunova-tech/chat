# 构建阶段
FROM eclipse-temurin:25-jdk AS build
WORKDIR /src
COPY . .
RUN ./gradlew bootJar --no-daemon -x test

# 运行阶段：只带 JRE，用普通用户运行
FROM eclipse-temurin:25-jre
# ffmpeg：上传视频时截一帧当封面、量时长（VideoPosters）。放在复制程序之前，这一层每次部署都能复用
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /src/build/libs/*.jar app.jar
USER app
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "app.jar"]
