# AI Commerce Intelligence

Backend: see [backend/README.md](backend/README.md). Frontend integration guide: [backend/docs/FRONTEND_INTEGRATION.md](backend/docs/FRONTEND_INTEGRATION.md).

## Frontend

`frontend` klasöründe `npm ci` ve `npm run dev` komutlarını çalıştırın. Vite varsayılan olarak `http://localhost:4173` adresini açar.

Canlı analiz için `frontend/.env.example` dosyasını `frontend/.env` olarak kopyalayın. `BACKEND_ORIGIN` alanına çalışan backend adresini, `BACKEND_API_KEY` alanına backend’in verdiği anahtarı yazın. React bu anahtara erişmez. Vite sunucusu analiz isteklerini aynı adresten backend’e iletir.

`npm test` katalog ve API bağlantısı testlerini, `npm run build` frontend derlemesini çalıştırır.
