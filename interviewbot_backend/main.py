import os
import uuid
import logging
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from interview_agent import InterviewAgent, test_ollama_models
from resume_parser import parse_resume
import asyncio
import wave  # For WAV debugging
import glob  # For pattern matching in cleanup

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="AI Interview System", version="1.0.0")

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

# Directories
UPLOAD_DIR = "uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True)

STATIC_AUDIO_DIR = os.path.join("static", "audio")
os.makedirs(STATIC_AUDIO_DIR, exist_ok=True)

app.mount("/static", StaticFiles(directory="static"), name="static")

# Active sessions
sessions = {}

def convert_audio_to_wav(input_path: str, output_path: str) -> bool:
    """Convert any audio format to WAV using pydub"""
    try:
        from pydub import AudioSegment
        
        # Load audio file (pydub auto-detects format)
        audio = AudioSegment.from_file(input_path)
        
        # Export as WAV with proper settings for speech_recognition
        audio.export(
            output_path,
            format="wav",
            parameters=["-ar", "16000", "-ac", "1"]  # 16kHz, mono
        )
        logger.info(f"✅ Converted audio to WAV: {output_path}")
        return True
    except Exception as e:
        logger.error(f"❌ Audio conversion failed: {str(e)}")
        return False

@app.get("/")
async def root():
    return {"message": "AI Interview System API", "status": "running"}

@app.post("/upload_resume/")
async def upload_resume(file: UploadFile = File(...)):
    allowed_extensions = ['.pdf', '.docx', '.txt']
    file_extension = os.path.splitext(file.filename)[1].lower()
    if file_extension not in allowed_extensions:
        raise HTTPException(status_code=400, detail=f"Unsupported file type. Allowed: {allowed_extensions}")

    file_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4()}_{file.filename}")
    content = await file.read()
    with open(file_path, "wb") as f:
        f.write(content)

    resume_text = parse_resume(file_path)
    if not resume_text or len(resume_text.strip()) < 50:
        raise HTTPException(status_code=400, detail="Resume content too short")

    session_id = str(uuid.uuid4())
    agent = InterviewAgent(resume_text)
    sessions[session_id] = {'agent': agent, 'file_path': file_path}

    first_question, audio_path = agent.interview_turn()
    return {
        "status": "success",
        "session_id": session_id,
        "first_question": first_question,
        "audio_path": audio_path
    }

@app.post("/ask/")
async def ask_question(session_id: str = Form(...), user_answer_audio: UploadFile = File(...)):
    if session_id not in sessions:
        raise HTTPException(status_code=404, detail="Invalid session ID")
    session = sessions[session_id]
    agent = session['agent']

    # Read the original audio content once
    original_content = await user_answer_audio.read()

    # Save temp copy for processing
    temp_audio_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4()}_temp_{user_answer_audio.filename}")
    with open(temp_audio_path, "wb") as f:
        f.write(original_content)

    # Convert to WAV format
    wav_audio_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4()}_converted.wav")
    conversion_success = convert_audio_to_wav(temp_audio_path, wav_audio_path)
    
    # Clean up temp file
    if os.path.exists(temp_audio_path):
        os.remove(temp_audio_path)
    
    if not conversion_success:
        if os.path.exists(wav_audio_path):
            os.remove(wav_audio_path)
        raise HTTPException(status_code=400, detail="Failed to convert audio format")

    # Log WAV details for debugging
    try:
        with wave.open(wav_audio_path, 'rb') as wf:
            duration = wf.getnframes() / wf.getframerate()
            logger.info(f"WAV info: channels={wf.getnchannels()}, rate={wf.getframerate()}, duration={duration:.2f}s")
    except Exception as e:
        logger.error(f"Failed to read WAV info: {str(e)}")

    # Transcribe using Google STT
    user_answer = None
    try:
        import speech_recognition as sr
        logger.info("✅ speech_recognition import successful")
        recognizer = sr.Recognizer()
        with sr.AudioFile(wav_audio_path) as source:
            audio_data = recognizer.record(source)
            user_answer = recognizer.recognize_google(audio_data)
        logger.info(f"✅ Google STT transcribed: {user_answer}")
        
        if not user_answer:
            raise HTTPException(status_code=400, detail="No speech detected in audio")
            
    except HTTPException:
        # Re-raise HTTPExceptions
        raise
    except ImportError:
        error_msg = "speech_recognition not installed. Run: pip install speechrecognition"
        logger.error(f"❌ {error_msg}")
        raise HTTPException(status_code=500, detail=error_msg)
    except sr.UnknownValueError:
        error_msg = "Google Speech Recognition could not understand audio"
        logger.error(f"❌ {error_msg}")
        raise HTTPException(status_code=400, detail=error_msg)
    except sr.RequestError as e:
        error_msg = f"Could not request results from Google Speech Recognition service; {e}"
        logger.error(f"❌ {error_msg}")
        raise HTTPException(status_code=500, detail=error_msg)
    except Exception as e:
        error_msg = f"STT failed: {str(e)}"
        logger.error(f"❌ {error_msg}", exc_info=True)  # Full traceback
        raise HTTPException(status_code=400, detail=error_msg)
    finally:
        # Clean up temporary WAV file
        if os.path.exists(wav_audio_path):
            os.remove(wav_audio_path)

    if not user_answer:
        raise HTTPException(status_code=400, detail="No speech detected in audio")

    # Get AI response
    ai_response, audio_path = agent.interview_turn(user_answer)
    return {
        "status": "success",
        "transcribed_answer": user_answer,
        "ai_response": ai_response,
        "audio_path": audio_path,
        "question_number": agent.question_count
    }

@app.get("/audio/{session_id}/{question_number}")
async def get_audio(session_id: str, question_number: int):
    session = sessions.get(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    audio_path = os.path.join(STATIC_AUDIO_DIR, f"{session['agent'].session_id}_q{question_number}.wav")
    if not os.path.exists(audio_path):
        raise HTTPException(status_code=404, detail="Audio file not found")
    
    return FileResponse(audio_path, media_type="audio/wav")

@app.delete("/session/{session_id}")
async def end_session(session_id: str):
    session = sessions.get(session_id)
    if session:
        # Remove resume
        if os.path.exists(session['file_path']):
            os.remove(session['file_path'])
        # Remove AI audio files
        agent = session['agent']
        for i in range(1, agent.question_count + 1):
            audio_file = os.path.join(STATIC_AUDIO_DIR, f"{agent.session_id}_q{i}.wav")
            if os.path.exists(audio_file):
                os.remove(audio_file)
        del sessions[session_id]
        return {"status": "success", "message": "Session ended"}
    raise HTTPException(status_code=404, detail="Session not found")

@app.get("/session/{session_id}/status")
async def get_session_status(session_id: str):
    session = sessions.get(session_id)
    if session:
        agent = session['agent']
        return {
            "status": "active",
            "question_count": agent.question_count,
            "model_used": agent.model_name
        }
    raise HTTPException(status_code=404, detail="Session not found")

if __name__ == "__main__":
    import uvicorn
    print("🚀 Starting AI Interview System...")
    
    # Check if pydub and ffmpeg are available
    try:
        from pydub import AudioSegment
        print("✅ pydub is installed")
    except ImportError:
        print("❌ pydub not found. Install: pip install pydub")
        print("❌ Also install ffmpeg: https://ffmpeg.org/download.html")
        exit(1)
    
    working_model = test_ollama_models()
    if working_model:
        server = uvicorn.Server(
            uvicorn.Config(app=app, host="0.0.0.0", port=8000)
        )
        try:
            server.run()
        except KeyboardInterrupt:
            print("Shutting down server...")
            asyncio.run(server.shutdown())
    else:
        print("❌ No working Ollama model found. Check 'ollama serve' and model pull")