import React, { useEffect, useRef, useState } from "react";
import { Button, Text, View, ActivityIndicator, TextInput, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Audio } from "expo-av";

type TopItem = { class: string; prob: number };
type ApiResp = { top_k: TopItem[]; tta: number; top_k_n: number };
type HealthResp = { ok: boolean; device?: string; classes?: number };

export default function App() {
  const [serverUrl, setServerUrl] = useState("http://192.168.0.222:8000"); // <-- поменяй на IP сервера
  const [status, setStatus] = useState<string>("Готово");
  const [isRecording, setIsRecording] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<TopItem[] | null>(null);
  const [health, setHealth] = useState<HealthResp | null>(null);
  const [healthErr, setHealthErr] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const recordingRef = useRef<Audio.Recording | null>(null);

  useEffect(() => {
    (async () => {
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) setStatus("Нет разрешения на микрофон");
    })();
  }, []);

  useEffect(() => {
  // при смене URL автоматически пингуем сервер
  checkHealth();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUrl]);

  async function checkHealth() {
    setCheckingHealth(true);
    setHealthErr(null);

    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 15000);

    try {
      const r = await fetch(`${serverUrl}/health`, { signal: controller.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = (await r.json()) as HealthResp;

      if (!data.ok) throw new Error("health ok=false");

      setHealth(data);
      setStatus(`Сервер OK (${data.device ?? "?"}, classes=${data.classes ?? "?"})`);
    } catch (e: any) {
      setHealth(null);
      setHealthErr(String(e?.message ?? e));
      setStatus("Сервер недоступен");
    } finally {
      clearTimeout(t);
      setCheckingHealth(false);
    }
  }



  async function startRecording() {
    setResult(null);
    setStatus("Подготовка записи…");

    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });

      const recording = new Audio.Recording();
      // AAC m4a по умолчанию (ок для ffmpeg на сервере)
      await recording.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      await recording.startAsync();

      recordingRef.current = recording;
      setIsRecording(true);
      setStatus("Запись 10 секунд…");
      // автоматическая остановка через 10 сек
      setTimeout(() => stopRecordingAndSend(), 10_000);
    } catch (e: any) {
      setStatus("Ошибка записи: " + String(e?.message ?? e));
      setIsRecording(false);
    }
  }

  async function stopRecordingAndSend() {
    const rec = recordingRef.current;
    if (!rec) return;

    setIsRecording(false);
    setIsLoading(true);
    setStatus("Остановка…");

    try {
      await rec.stopAndUnloadAsync();
      const uri = rec.getURI();
      recordingRef.current = null;

      if (!uri) throw new Error("recording uri is null");
      setStatus("Отправка на сервер…");

      const form = new FormData();
      form.append("file", {
        uri,
        name: "recording.m4a",
        type: "audio/mp4",
      } as any);

      const url = `${serverUrl}/predict?tta=5&top_k=3`;
      const resp = await fetch(url, {
        method: "POST",
        body: form,
        headers: {
          // НЕ ставь Content-Type руками — fetch сам проставит boundary для multipart
        },
      });

      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${txt}`);
      }

      const data = (await resp.json()) as ApiResp;
      setResult(data.top_k);
      setStatus("Готово");
    } catch (e: any) {
      setStatus("Ошибка отправки/распознавания: " + String(e?.message ?? e));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, padding: 16, gap: 12 }}>
      <Text style={{ fontSize: 20, fontWeight: "600" }}>BirdLover</Text>

      <View style={{ gap: 6 }}>
        <Text>URL сервера:</Text>
        <TextInput
          value={serverUrl}
          onChangeText={setServerUrl}
          autoCapitalize="none"
          style={{
            borderWidth: 1,
            padding: 10,
            borderRadius: 8,
          }}
        />
        <Text style={{ opacity: 0.7 }}>
          Совет: сервер должен быть доступен из телефона по LAN IP (не localhost).
        </Text>
      </View>

      <View style={{ gap: 6 }}>
        <Text>
          Health:{" "}
          {health ? `✅ OK (${health.device ?? "?"}, classes=${health.classes ?? "?"})` :
          checkingHealth ? "⏳ проверка…" :
          `❌ нет (${healthErr ?? "unknown"})`}
        </Text>

        <Button title="Проверить /health" onPress={checkHealth} disabled={checkingHealth} />
      </View>


      <Text>Статус: {status}</Text>

      {isLoading && <ActivityIndicator size="large" />}

      <Button
        title={isRecording ? "Идёт запись…" : "Записать 10 секунд и распознать"}
        onPress={startRecording}
        disabled={isRecording || isLoading || !health}
      />

      <View style={{ marginTop: 16, gap: 6 }}>
        <Text style={{ fontSize: 16, fontWeight: "600" }}>Результат (Top-3):</Text>
        {result ? (
          result.map((r, i) => (
            <Text key={i} style={{ fontSize: 16 }}>
              {i + 1}. {r.class} — {(r.prob * 100).toFixed(1)}%
            </Text>
          ))
        ) : (
          <Text style={{ opacity: 0.7 }}>Пока пусто</Text>
        )}
      </View>
    </SafeAreaView>
  );
}
