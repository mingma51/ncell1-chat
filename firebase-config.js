// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBlhuRE7fgflD3VovVyqNSR4qOogpzIbTA",
  authDomain: "ncell1-chat.firebaseapp.com",
  projectId: "ncell1-chat",
  storageBucket: "ncell1-chat.firebasestorage.app",
  messagingSenderId: "492984214860",
  appId: "1:492984214860:web:1e91eaf2d2d5c1a44ddbe9",
  measurementId: "G-X8Y5XGQT4L"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app); 
