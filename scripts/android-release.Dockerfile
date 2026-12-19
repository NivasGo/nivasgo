# Build image for scripts/android-release.mjs on Windows (native build paths there pass 260 characters):
# Node 24, JDK 17 and the Android SDK/NDK that React Native 0.88 / Expo 58 use. Nothing secret goes in.
FROM node:24-bookworm
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends openjdk-17-jdk-headless unzip curl git \
    && rm -rf /var/lib/apt/lists/*
ENV ANDROID_HOME=/opt/android ANDROID_SDK_ROOT=/opt/android JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
RUN mkdir -p $ANDROID_HOME/cmdline-tools && cd /tmp \
    && curl -fsSL -o t.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip \
    && unzip -q t.zip && mv cmdline-tools $ANDROID_HOME/cmdline-tools/latest && rm t.zip
ENV PATH=$PATH:$ANDROID_HOME/cmdline-tools/latest/bin
RUN yes | sdkmanager --licenses >/dev/null \
    && sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0" "ndk;27.1.12297006" "cmake;3.22.1" >/dev/null
RUN corepack enable
