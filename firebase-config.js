/* ==========================================================
   Ncell1 Chat - CONFIG FILE
   Yo file ma tapai ko Firebase config paste garnus.
   (Firebase Console > Project settings > Your apps > Web app)
   ========================================================== */

const firebaseConfig = {
  apiKey: "PASTE_YOUR_API_KEY",
  authDomain: "PASTE_YOUR_PROJECT_ID.firebaseapp.com",
  databaseURL: "https://PASTE_YOUR_PROJECT_ID-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "PASTE_YOUR_PROJECT_ID",
  storageBucket: "PASTE_YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "PASTE_YOUR_SENDER_ID",
  appId: "PASTE_YOUR_APP_ID"
};

/* ==========================================================
   AI BOT (Ncell1 Bot) - Google Gemini free API key
   Key banaune: https://aistudio.google.com/apikey
   Key ma "HTTP referrer" restriction launus (instructions hernus).
   Key nahalda pani chat kaam garchha, tara /ai le jawaf dinna.
   ========================================================== */
const AI_CONFIG = {
  apiKey: "PASTE_YOUR_GEMINI_API_KEY",
  model: "gemini-2.5-flash"   // model nam change bhayo bhane yaha thapnus
};
