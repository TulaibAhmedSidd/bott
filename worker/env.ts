// Must be imported FIRST: loads .env.local then .env before any module reads process.env.
import dotenv from 'dotenv'

dotenv.config({ path: '.env.local', quiet: true })
dotenv.config({ quiet: true })
