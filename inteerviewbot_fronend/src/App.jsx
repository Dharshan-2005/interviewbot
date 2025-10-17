// src/App.jsx
import { useState, useEffect } from 'react';
import UploadResume from './components/UploadResume';
import Interview from './components/Interview';

function App() {
  const [sessionId, setSessionId] = useState(null);
  const [initialQuestion, setInitialQuestion] = useState('');
  const [initialAudioUrl, setInitialAudioUrl] = useState(null);
  const [isInterviewActive, setIsInterviewActive] = useState(false);

  useEffect(() => {
    // Load session from localStorage on mount
    const savedSession = localStorage.getItem('interviewSessionId');
    if (savedSession) {
      setSessionId(savedSession);
      setIsInterviewActive(true);
      // Optionally load initial data if stored, but for simplicity, re-upload if needed
    }
  }, []);

  const handleSessionStart = (newSessionId, firstQuestion = '', audioUrl = null) => {
    setSessionId(newSessionId);
    setInitialQuestion(firstQuestion);
    setInitialAudioUrl(audioUrl);
    localStorage.setItem('interviewSessionId', newSessionId);
    setIsInterviewActive(true);
  };

  const handleSessionEnd = () => {
    setSessionId(null);
    setInitialQuestion('');
    setInitialAudioUrl(null);
    localStorage.removeItem('interviewSessionId');
    setIsInterviewActive(false);
  };

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-4xl mx-auto px-4">
        <h1 className="text-4xl font-bold text-center text-gray-900 mb-8">
          AI Technical Interview
        </h1>
        {!isInterviewActive ? (
          <UploadResume onSessionStart={handleSessionStart} />
        ) : (
          <Interview 
            sessionId={sessionId} 
            onSessionEnd={handleSessionEnd}
            initialQuestion={initialQuestion}
            initialAudioUrl={initialAudioUrl}
          />
        )}
      </div>
    </div>
  );
}

export default App;