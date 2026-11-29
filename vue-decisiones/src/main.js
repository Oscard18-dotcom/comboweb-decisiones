import { createApp } from 'vue';
import App from './App.vue';
import './styles.css';

createApp(App).mount('#app');

// El marco que contiene esta pantalla ajusta su alto al contenido.
const avisarAltura = () => window.parent !== window && window.parent.postMessage({ tipo: 'altura-decisiones', px: document.body.offsetHeight }, window.location.origin);
new ResizeObserver(avisarAltura).observe(document.body);
