import axios from 'axios';

window.axios = axios;
document.querySelector('[data-build-status]').textContent = 'Assets built inside browser Linux';
