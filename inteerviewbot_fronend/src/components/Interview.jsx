import { useState, useEffect, useRef } from 'react';
import { MicrophoneIcon, StopIcon, PlayIcon, XMarkIcon } from '@heroicons/react/24/outline';

const Interview = ({ sessionId, onSessionEnd, initialQuestion, initialAudioUrl }) => {
  const [questionNumber, setQuestionNumber] = useState(1);
  const [aiResponse, setAiResponse] = useState(initialQuestion || '');
  const [transcribedAnswer, setTranscribedAnswer] = useState('');
  const [recording, setRecording] = useState(false);
  const [audioUrl, setAudioUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const audioRef = useRef(null);

  // Load initial question audio on mount
  useEffect(() => {
    if (sessionId) {
      // Set initial audio URL - use full backend URL
      const fullAudioUrl = `http://localhost:8000/audio/${sessionId}/1`;
      setAudioUrl(fullAudioUrl);
      
      // If no initial question provided, fetch it
      if (!initialQuestion) {
        fetchStatus();
      }
    }
  }, [sessionId]);

  const fetchStatus = async () => {
    try {
      const response = await fetch(`http://localhost:8000/session/${sessionId}/status`);
      if (response.ok) {
        const data = await response.json();
        setQuestionNumber(data.question_count);
      }
    } catch (err) {
      console.error('Failed to fetch session status:', err);
    }
  };

  const startRecording = async () => {
    try {
      // Request high-quality audio
      const stream = await navigator.mediaDevices.getUserMedia({ 
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 44100,
          channelCount: 1
        }
      });
      
      // Try different formats in order of preference
      let mimeType = 'audio/webm;codecs=opus';
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = 'audio/webm';
      }
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = 'audio/ogg;codecs=opus';
      }
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = 'audio/ogg';
      }
      
      console.log('🎤 Using MIME type:', mimeType);
      
      mediaRecorderRef.current = new MediaRecorder(stream, { 
        mimeType: mimeType,
        audioBitsPerSecond: 128000
      });
      audioChunksRef.current = [];

      mediaRecorderRef.current.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
          console.log('📊 Audio chunk received:', event.data.size, 'bytes');
        }
      };

      mediaRecorderRef.current.onstop = async () => {
        console.log('🛑 Recording stopped. Total chunks:', audioChunksRef.current.length);
        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
        console.log('📦 Final blob size:', audioBlob.size, 'bytes');
        
        if (audioBlob.size < 1000) {
          setError('Recording too short. Please speak for at least 2 seconds.');
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        
        await sendRecording(audioBlob);
        stream.getTracks().forEach(track => track.stop());
      };

      // Start recording with data available every second
      mediaRecorderRef.current.start(1000);
      setRecording(true);
      setError(null);
      console.log('🎙️ Recording started...');
    } catch (err) {
      setError('Failed to access microphone. Please check permissions.');
      console.error('Microphone error:', err);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  };

  const sendRecording = async (audioBlob) => {
    setLoading(true);
    setError(null);
    
    console.log('📤 Sending recording...', {
      blobSize: audioBlob.size,
      blobType: audioBlob.type,
      sessionId: sessionId
    });
    
    const formData = new FormData();
    formData.append('user_answer_audio', audioBlob, 'response.webm');
    formData.append('session_id', sessionId);

    try {
      const response = await fetch('http://localhost:8000/ask/', {
        method: 'POST',
        body: formData,
      });

      console.log('📥 Response status:', response.status);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ Error response:', errorText);
        
        let errorData;
        try {
          errorData = JSON.parse(errorText);
        } catch {
          errorData = { detail: errorText };
        }
        
        throw new Error(errorData.detail || `Upload failed: ${response.statusText}`);
      }

      const data = await response.json();
      console.log('✅ Success:', data);
      
      setTranscribedAnswer(data.transcribed_answer);
      setAiResponse(data.ai_response);
      setQuestionNumber(data.question_number);
      
      // Set full audio URL for the new question
      const newAudioUrl = `http://localhost:8000/audio/${sessionId}/${data.question_number}`;
      setAudioUrl(newAudioUrl);
    } catch (err) {
      console.error('❌ Recording send error:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const playAudio = () => {
    if (audioRef.current && audioUrl) {
      // Force reload the audio source
      audioRef.current.load();
      audioRef.current.play().catch(err => {
        console.error('Audio playback error:', err);
        setError('Failed to play audio. The file may not be ready yet.');
      });
    }
  };

  const endSession = async () => {
    try {
      await fetch(`http://localhost:8000/session/${sessionId}`, { method: 'DELETE' });
      onSessionEnd();
    } catch (err) {
      console.error('Failed to end session:', err);
    }
  };

  return (
    <div className="bg-white rounded-lg shadow-md p-8 space-y-6">
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-semibold">Question {questionNumber}</h2>
        <button
          onClick={endSession}
          className="flex items-center space-x-1 text-red-600 hover:text-red-800"
        >
          <XMarkIcon className="h-5 w-5" />
          <span>End Interview</span>
        </button>
      </div>

      {/* AI Response */}
      <div className="border-l-4 border-blue-500 pl-4">
        <p className="text-gray-800 mb-2 font-medium">AI: {aiResponse}</p>
        {audioUrl && (
          <div className="flex items-center space-x-2">
            <button
              onClick={playAudio}
              className="p-2 bg-blue-100 rounded-full hover:bg-blue-200"
              title="Play audio response"
            >
              <PlayIcon className="h-5 w-5 text-blue-600" />
            </button>
            <audio 
              ref={audioRef} 
              src={audioUrl}
              preload="auto"
              onError={(e) => {
                console.error('Audio load error:', e);
                setError('Audio file not available');
              }}
              className="hidden" 
            />
          </div>
        )}
      </div>

      {/* Recording Controls */}
      <div className="flex flex-col items-center space-y-3 p-4 bg-gray-50 rounded-lg">
        <div className="flex justify-center space-x-4">
          {recording ? (
            <div className="flex flex-col items-center space-y-2">
              <button
                onClick={stopRecording}
                className="flex items-center space-x-2 bg-red-500 text-white px-6 py-3 rounded-full hover:bg-red-600"
              >
                <StopIcon className="h-5 w-5" />
                <span>Stop Recording</span>
              </button>
              <div className="flex items-center space-x-2 text-red-600 animate-pulse">
                <div className="w-3 h-3 bg-red-600 rounded-full"></div>
                <span className="text-sm font-medium">Recording... Speak clearly</span>
              </div>
            </div>
          ) : (
            <button
              onClick={startRecording}
              className="flex items-center space-x-2 bg-blue-500 text-white px-6 py-3 rounded-full hover:bg-blue-600 disabled:opacity-50"
              disabled={recording || loading}
            >
              <MicrophoneIcon className="h-5 w-5" />
              <span>Record Answer</span>
            </button>
          )}
          {loading && !recording && (
            <div className="flex items-center space-x-2 text-blue-600">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600"></div>
              <span>Processing...</span>
            </div>
          )}
        </div>
        {!recording && !loading && (
          <p className="text-xs text-gray-500 text-center">
            💡 Tip: Speak for at least 3-5 seconds for best results
          </p>
        )}
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded p-3">
          <p className="text-red-600 text-sm">{error}</p>
        </div>
      )}
    </div>
  );
};

export default Interview;