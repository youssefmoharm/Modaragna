# Counts people in ordinary IP cameras and sends only the number. Used by the "counter" profile of
# docker-compose.live.yml, and it also runs alone on a computer near the cameras (docs/deployment.md).
ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE} AS build
ENV CI=true
WORKDIR /repo
COPY . .
RUN --mount=type=secret,id=npm_ca,required=false \
    --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    sh -c '[ -f /run/secrets/npm_ca ] && export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; \
      npm install -g pnpm@10.28.0 --silent && \
      pnpm install --frozen-lockfile --filter @modaragna/people-counter && \
      pnpm --filter @modaragna/people-counter run build && \
      pnpm --filter @modaragna/people-counter deploy --legacy --prod /out' \
  && cd /out && find node_modules -type d \( -path "*onnxruntime-node/bin/napi-v6/darwin" -o -path "*onnxruntime-node/bin/napi-v6/win32" \) -prune -exec rm -rf {} +

FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg libstdc++6 && rm -rf /var/lib/apt/lists/* \
  && useradd --system counter
WORKDIR /app
COPY --from=build /usr/local/bin/node /usr/local/bin/node
# RT-DETR v2 (R18), a general object detector trained on COCO photos. Apache License 2.0.
# https://huggingface.co/onnx-community/rtdetr_v2_r18vd-ONNX  Only its "person" class is used.
ADD --chmod=644 --checksum=sha256:583a236ac21c95a7fd94f284fc21485e42355bfef82c27011ba78fbc09ee87e2 \
  https://huggingface.co/onnx-community/rtdetr_v2_r18vd-ONNX/resolve/936f90b6a476c6da4dfe053fc521af55285976ba/onnx/model.onnx /app/model.onnx
COPY --from=build /out ./
ENV NODE_ENV=production COUNTER_SETTINGS=/config/cameras.json COUNTER_MODEL=/app/model.onnx
USER counter
ENTRYPOINT ["node", "dist/main.js"]
