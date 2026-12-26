export const languages = {
  ko: {
    name: "한국어", locale: "ko_KR", home: "내 GPU에서 실행할 수 있는 AI 모델은?", list: "로컬 AI 모델별 VRAM 요구량 비교",
    lead: "그래픽 카드의 전용 비디오 메모리 용량을 입력하면 모델 가중치가 메모리에 들어가는지 확인할 수 있습니다.",
    guide: "같은 모델이라도 양자화 방식에 따라 메모리 사용량이 달라집니다. 대화가 길어지면 추가 메모리가 필요하므로 여유 공간을 남겨 두세요.",
    memory: "사용 가능한 VRAM", model: "모델", quant: "양자화", context: "최대 토큰 수", more: "GPU 자동 감지 및 속도 예측 (영어)",
    needs: "실행에 필요한 VRAM", approx: "예상 메모리 사용량", fits: "입력한 용량 이하", exceeds: "입력한 용량 초과", all: "전체 모델 보기"
  },
  ja: {
    name: "日本語", locale: "ja_JP", home: "自分のGPUで動かせるAIモデルは？", list: "ローカルAIモデルの必要VRAMを比較",
    lead: "グラフィックボードの専用ビデオメモリ容量を入力すると、モデルの重みが収まるかどうかを確認できます。",
    guide: "同じモデルでも量子化方式によって必要なメモリは変わります。会話が長くなるとメモリ使用量が増えるので、余裕を持って選びましょう。",
    memory: "利用可能なVRAM", model: "モデル", quant: "量子化方式", context: "最大トークン数", more: "GPUの自動検出と速度の推定（英語）",
    needs: "必要なVRAM", approx: "推定メモリ使用量", fits: "容量内", exceeds: "容量超過", all: "全モデルを見る"
  },
  zh: {
    name: "简体中文", locale: "zh_CN", home: "我的显卡能在本地运行哪些 AI 模型？", list: "本地 AI 模型显存需求对比",
    lead: "输入显卡的可用显存容量，查看哪些模型的权重能装入显存。",
    guide: "同一模型采用不同量化方式时，显存占用也会不同。对话越长，缓存所需的显存就越多，请为运行时和上下文预留空间。",
    memory: "可用显存", model: "模型", quant: "量化方式", context: "最大上下文长度（词元）", more: "自动检测显卡并估算速度（英文）",
    needs: "运行所需的显存", approx: "预计显存占用", fits: "容量以内", exceeds: "超出容量", all: "查看全部模型"
  },
  tr: {
    name: "Türkçe", locale: "tr_TR", home: "Ekran kartım hangi yapay zekâ modellerini çalıştırır?", list: "Yerel yapay zekâ modellerinin VRAM gereksinimleri",
    lead: "Modelin sığıp sığmadığını görmek için ekran kartınızın kullanılabilir belleğini girin.",
    guide: "Bellek ihtiyacı nicelemeye göre değişir. Uzun sohbetler için bellekte pay bırakın.",
    memory: "Kullanılabilir VRAM", model: "Model", quant: "Niceleme", context: "En fazla token", more: "GPU algılama ve hız tahmini (İngilizce)",
    needs: "VRAM gereksinimleri", approx: "Tahmini VRAM", fits: "Belleğe sığıyor", exceeds: "Bellek yetersiz", all: "Tüm modelleri gör"
  }
} as const
export type Language = keyof typeof languages
export const languageCodes = Object.keys(languages) as Language[]
