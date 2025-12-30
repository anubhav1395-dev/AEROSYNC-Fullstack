const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Amadeus = require('amadeus');
const { createClient } = require('@supabase/supabase-js'); // New import
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

// --- CONFIGURATION ---
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'AEROSYNC_777_SECRET_KEY';

// --- SUPABASE SETUP ---
// Use your Project URL and Publishable Key from your .env file
const supabase = createClient(
  process.env.SUPABASE_URL, 
  process.env.SUPABASE_KEY
);
//-------Amadeus--------------
const amadeus = new Amadeus({
  clientId: process.env.AMADEUS_CLIENT_ID,
  clientSecret: process.env.AMADEUS_CLIENT_SECRET
});
// --- MIDDLEWARE: Verify Token ---
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'No Token Provided' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: 'Invalid Token' });
    req.user = user;
    next();
  });
};

// --- AUTH ENDPOINTS ---

// --- AUTH ENDPOINTS ---

// Register (Refactored: Passport removed)
app.post('/api/auth/signup', async (req, res) => {
  const { email, password, name, preference } = req.body;

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    const { data, error } = await supabase
      .from('users')
      .insert([
        { 
          name, 
          email, 
          password: hashedPassword, 
          preference: preference || 'Economy'
        }
      ])
      .select();

    if (error) {
      if (error.code === '23505') return res.status(400).json({ message: 'User already exists' });
      throw error;
    }

    res.status(201).json({ message: 'User created successfully', user: data[0] });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;

  try {
    const { data: user, error } = await supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .single();

    if (error || !user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '2h' });
    
    res.json({ 
      token, 
      user: { id: user.id, email: user.email, name: user.name } 
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error during login' });
  }
});
// --- RESOURCE ENDPOINTS ---

app.get('/api/flights', async (req, res) => {
  const { data, error } = await supabase.from('flights').select('*');
  if (error) return res.status(500).json(error);
  res.json(data);
});

// POST /api/bookings - Save the final reservation
app.post('/api/bookings', authenticateToken, async (req, res) => {
  const { flightData, passportNumber } = req.body;
  const userId = req.user.id; // From JWT middleware

  try {
    const { data, error } = await supabase
      .from('bookings')
      .insert([
        { 
          user_id: userId, 
          // Storing the actual flight details so we don't lose them when the API session ends
          flight_details: {
            airline: flightData.airline,
            price: flightData.price,
            currency: flightData.currency,
            duration: flightData.duration
          },
          passport_number: passportNumber,
          status: 'Confirmed'
        }
      ])
      .select();

    if (error) throw error;

    res.status(201).json({ message: 'Booking successful!', booking: data[0] });
  } catch (err) {
    res.status(500).json({ message: 'Database error: ' + err.message });
  }
});
// user-bookings
app.get('/api/my-bookings', authenticateToken, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('bookings')
      .then(res => res.select('*').eq('user_id', req.user.id)); // Filter by User ID

    if (error) throw error;
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/flights/search', async (req, res) => {
  const { origin, destination, date } = req.query;

  try {
    const response = await amadeus.shopping.flightOffersSearch.get({
      originLocationCode: origin.toUpperCase(),
      destinationLocationCode: destination.toUpperCase(),
      departureDate: date,
      adults: '1',
      max: 10 // Get the top 10 cheapest results
    });

    // Simplify the data for your Angular components
    const simplifiedData = response.data.map(offer => {
      const itinerary = offer.itineraries[0];
      return {
        id: offer.id,
        airline: offer.validatingAirlineCodes[0],
        // Duration format from Amadeus is "PT7H45M", let's clean it up
        duration: itinerary.duration.replace('PT', '').toLowerCase(),
        price: offer.price.total,
        currency: offer.price.currency,
        segments: itinerary.segments.map(s => ({
          departure: s.departure.iataCode,
          arrival: s.arrival.iataCode,
          at: s.departure.at
        })),
        // Important: Save the raw offer so we can use it later for booking
        rawOffer: offer 
      };
    });

    res.json(simplifiedData);
  } catch (error) {
    res.status(500).json({ message: 'Search failed', error: error.code });
  }
});

app.listen(PORT, () => console.log(`✈ AeroSync Backend + Supabase on http://localhost:${PORT}`));