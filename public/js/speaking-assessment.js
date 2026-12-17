// Shared by the browser and server. Source: Penilaian Speaking Terbaru.docx.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SpeakingAssessment = factory();
})(typeof window === 'undefined' ? this : window, function () {
  const version = 'speaking-1-9-v1';
  const bands = {
  "speaking": [
    {
      "cefr": "A1",
      "range": "<3.0",
      "level": "Beginner",
      "description": "Produces basic responses with frequent pauses"
    },
    {
      "cefr": "A2",
      "range": "3.0 - 3.5",
      "level": "Elementary",
      "description": "Can speak in simple sentences about familiar topics"
    },
    {
      "cefr": "B1",
      "range": "4.0 - 5.0",
      "level": "Intermediate",
      "description": "Communicates effectively with moderate fluency"
    },
    {
      "cefr": "B2",
      "range": "5.5 - 6.5",
      "level": "Upper Intermediate",
      "description": "Speaks fluently and confidently on a wide range of topics"
    },
    {
      "cefr": "C1",
      "range": "7.0 - 8.0",
      "level": "Advanced",
      "description": "Communicates complex ideas clearly and naturally"
    },
    {
      "cefr": "C2",
      "range": "8.5 - 9.0",
      "level": "Proficient",
      "description": "Speaks effortlessly with near-native fluency"
    }
  ],
  "pronunciation": [
    {
      "cefr": "A1",
      "range": "<3.0",
      "level": "Beginner",
      "description": "Speech is often unclear due to pronunciation"
    },
    {
      "cefr": "A2",
      "range": "3.0 - 3.5",
      "level": "Elementary",
      "description": "Pronounces familiar words with acceptable clarity"
    },
    {
      "cefr": "B1",
      "range": "4.0 - 5.0",
      "level": "Intermediate",
      "description": "Pronunciation is generally clear and understandable"
    },
    {
      "cefr": "B2",
      "range": "5.5 - 6.5",
      "level": "Upper Intermediate",
      "description": "Pronunciation is natural with only minor errors"
    },
    {
      "cefr": "C1",
      "range": "7.0 - 8.0",
      "level": "Advanced",
      "description": "Speaks with accurate and highly natural pronunciation"
    },
    {
      "cefr": "C2",
      "range": "8.5 - 9.0",
      "level": "Proficient",
      "description": "Pronunciation is near-native and consistently natural"
    }
  ],
  "grammar": [
    {
      "cefr": "A1",
      "range": "<3.0",
      "level": "Beginner",
      "description": "Uses basic grammar with frequent errors"
    },
    {
      "cefr": "A2",
      "range": "3.0 - 3.5",
      "level": "Elementary",
      "description": "Uses common grammar with some accuracy"
    },
    {
      "cefr": "B1",
      "range": "4.0 - 5.0",
      "level": "Intermediate",
      "description": "Uses varied grammar with generally good accuracy"
    },
    {
      "cefr": "B2",
      "range": "5.5 - 6.5",
      "level": "Upper Intermediate",
      "description": "Uses grammar accurately with only minor errors"
    },
    {
      "cefr": "C1",
      "range": "7.0 - 8.0",
      "level": "Advanced",
      "description": "Applies grammar accurately and consistently"
    },
    {
      "cefr": "C2",
      "range": "8.5 - 9.0",
      "level": "Proficient",
      "description": "Shows near-native control of complex grammar"
    }
  ],
  "vocabulary": [
    {
      "cefr": "A1",
      "range": "<3.0",
      "level": "Beginner",
      "description": "Uses a limited range of basic vocabulary"
    },
    {
      "cefr": "A2",
      "range": "3.0 - 3.5",
      "level": "Elementary",
      "description": "Uses common vocabulary for daily communication"
    },
    {
      "cefr": "B1",
      "range": "4.0 - 5.0",
      "level": "Intermediate",
      "description": "Uses sufficient vocabulary for familiar topics"
    },
    {
      "cefr": "B2",
      "range": "5.5 - 6.5",
      "level": "Upper Intermediate",
      "description": "Demonstrates a broad and accurate vocabulary"
    },
    {
      "cefr": "C1",
      "range": "7.0 - 8.0",
      "level": "Advanced",
      "description": "Uses varied vocabulary with high accuracy"
    },
    {
      "cefr": "C2",
      "range": "8.5 - 9.0",
      "level": "Proficient",
      "description": "Demonstrates near-native vocabulary mastery"
    }
  ],
  "understanding": [
    {
      "cefr": "A1",
      "range": "<3.0",
      "level": "Beginner",
      "description": "understand simple spoken and written English on familiar topics"
    },
    {
      "cefr": "A2",
      "range": "3.0 - 3.5",
      "level": "Elementary",
      "description": "Understands everyday English used in familiar situations"
    },
    {
      "cefr": "B1",
      "range": "4.0 - 5.0",
      "level": "Intermediate",
      "description": "understand the main points of spoken and written English on familiar topics"
    },
    {
      "cefr": "B2",
      "range": "5.5 - 6.5",
      "level": "Upper Intermediate",
      "description": "understand complex spoken and written English on a wide range of topics"
    },
    {
      "cefr": "C1",
      "range": "7.0 - 8.0",
      "level": "Advanced",
      "description": "understand complex spoken and written English with a high level of accuracy"
    },
    {
      "cefr": "C2",
      "range": "8.5 - 9.0",
      "level": "Proficient",
      "description": "understand virtually all spoken and written English with complete accuracy"
    }
  ]
};
  const keys = Object.keys(bands);
  const labels = { speaking: 'Fluency', pronunciation: 'Pronunciation', grammar: 'Grammar', vocabulary: 'Vocabulary', understanding: 'Understanding' };
  function parseScore(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    if (String(value).trim() === '') return null;
    const score = Number(value);
    return Number.isFinite(score) && score >= 1 && score <= 9 && Number.isInteger(score * 2) ? score : null;
  }
  function assess(key, value) {
    const score = parseScore(value);
    if (!Object.prototype.hasOwnProperty.call(bands, key) || score === null) return null;
    const index = score < 3 ? 0 : score <= 3.5 ? 1 : score <= 5 ? 2 : score <= 6.5 ? 3 : score <= 8 ? 4 : 5;
    const { cefr, level, description } = bands[key][index];
    return { score, cefr, level, description };
  }
  return { version, keys, labels, parseScore, assess };
});
