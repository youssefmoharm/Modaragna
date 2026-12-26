# Speech-to-text on the server itself: whisper.cpp behind an OpenAI-compatible address. No key, and no
# recording leaves the server. Used by the "speech" profile of docker-compose.live.yml.
FROM ubuntu:24.04 AS build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake && rm -rf /var/lib/apt/lists/*
WORKDIR /src
ADD --checksum=sha256:7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445 \
  https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.9.6.tar.gz /tmp/src.tgz
RUN tar xzf /tmp/src.tgz --strip-components 1
# Not tuned to the machine that builds it, so the image also runs on another server.
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=OFF -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF \
  && cmake --build build --target whisper-server -j "$(nproc)"

FROM ubuntu:24.04
# ffmpeg reads MP3, MP4 and M4A recordings.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg libgomp1 && rm -rf /var/lib/apt/lists/* \
  && useradd --system speech && install -d -o speech /models /work
COPY --from=build /src/build/bin/whisper-server /usr/local/bin/
COPY infra/speech/start.sh /usr/local/bin/start-speech
USER speech
WORKDIR /work
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=30m CMD curl -fs http://127.0.0.1:8080/health || exit 1
CMD ["sh", "/usr/local/bin/start-speech"]
