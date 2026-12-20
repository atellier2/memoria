import { Route, Routes } from 'react-router-dom';
import Login from './pages/Login';
import CardsList from './pages/CardsList';
import CardCreate from './pages/CardCreate';
import CardPage from './pages/CardPage';
import CardView from './pages/CardView';
import CardEditForm from './pages/CardEditForm';
import ReviewSession from './pages/ReviewSession';
import Toaster from './components/Toaster';

// Chaque écran rend sa propre barre supérieure (AppBar) : retour, titre et
// action dépendent de l'écran, il n'y a donc plus de navigation globale.
export default function App() {
  return (
    <div className="app">
      <Routes>
        <Route path="/" element={<CardsList />} />
        <Route path="/login" element={<Login />} />
        <Route path="/cards/new" element={<CardCreate />} />
        <Route path="/cards/:id" element={<CardPage />}>
          <Route index element={<CardView />} />
          <Route path="edit" element={<CardEditForm />} />
          <Route path="review" element={<ReviewSession />} />
        </Route>
      </Routes>
      <Toaster />
    </div>
  );
}
