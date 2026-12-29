import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle, Shield, Users, Menu, X, MapPin,
  FileText, Bell, Car, BarChart, KeyRound, Truck
} from 'lucide-react';
import { useHomeStats } from '../utils/useHomeStats';

const FEATURES = [
  { icon: FileText, title: 'Online Requests', description: 'Ask for a vehicle in a few minutes, with pickup and destination marked on the map' },
  { icon: CheckCircle, title: 'Clear Approvals', description: 'Each request goes to the department head, then the Registrar, and you can see where it is' },
  { icon: MapPin, title: 'Live Trip Tracking', description: 'See the car on the map, with its arrival time, once the driver is on the way' },
  { icon: Car, title: 'Shared Cars', description: 'People going the same way at about the same time can ride in one car' },
  { icon: KeyRound, title: 'Safe Trip Start', description: 'The trip starts only when you give the driver your OTP' },
  { icon: Bell, title: 'Notifications', description: 'Be told when your request is approved, a vehicle is assigned and the trip is finished' },
  { icon: BarChart, title: 'Records & Reports', description: 'Meter readings, fuel and charges are kept for every trip, with PDF and Excel export' },
  { icon: Shield, title: 'Access by Role', description: 'Everyone sees only the requests and tools their role needs' },
];

const STEPS = [
  { number: '1', title: 'Request', description: 'Fill in where, when and how many people are travelling' },
  { number: '2', title: 'Approval', description: 'The department head and then the Registrar approve it' },
  { number: '3', title: 'Vehicle', description: 'The transport office assigns a vehicle and driver' },
  { number: '4', title: 'Trip', description: 'Give the driver your OTP, follow the car live, and confirm the trip at the end' },
];

const ROLES = [
  { title: 'Faculty & Staff', description: 'Request a vehicle and follow it until the trip is done', icon: Users },
  { title: 'Heads & Registrar', description: 'Review and approve requests in one place', icon: CheckCircle },
  { title: 'Transport Office', description: 'Assign vehicles and drivers, and keep the records', icon: Car },
  { title: 'Drivers', description: 'See assigned trips and share location from the Android app', icon: Truck, link: { to: '/driver-app', label: 'Get the driver app' } },
];

const STATS = [
  { key: 'trips', label: 'Trips Completed' },
  { key: 'km', label: 'Kilometres Travelled' },
  { key: 'departments', label: 'Departments' },
  { key: 'vehicles', label: 'Vehicles' },
];

const LandingPage = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const stats = useHomeStats();
  const shownStats = STATS.filter(({ key }) => stats?.[key] > 0);
  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <div className="min-h-screen bg-white">
      {/* Navigation */}
      <nav className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            {/* Logo */}
            <Link to="/" className="flex items-center">
              <img src="/images/ttms-logo.png" alt="TTMS Logo" style={{ height: '45px' }} />
            </Link>

            {/* Desktop Navigation */}
            <div className="hidden md:flex items-center space-x-8">
              <a href="#features" className="text-gray-700 hover:text-blue-600 font-medium transition-colors">
                Features
              </a>
              <a href="#how-it-works" className="text-gray-700 hover:text-blue-600 font-medium transition-colors">
                How It Works
              </a>
              <a href="#contact" className="text-gray-700 hover:text-blue-600 font-medium transition-colors">
                Contact
              </a>
              <Link to="/developer" className="text-gray-700 hover:text-blue-600 font-medium transition-colors">
                Developer
              </Link>
              <Link to="/login" className="text-gray-700 hover:text-blue-600 font-medium transition-colors">
                Login
              </Link>
              <Link
                to="/register"
                className="bg-blue-600 text-white px-6 py-2 rounded-lg font-semibold hover:bg-blue-700 transition-all"
              >
                Register
              </Link>
            </div>

            {/* Mobile Menu Button */}
            <button
              className="md:hidden p-2"
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-white border-t">
            <div className="px-4 py-4 space-y-3">
              <a href="#features" onClick={closeMenu} className="block text-gray-700 hover:text-blue-600 font-medium py-2">
                Features
              </a>
              <a href="#how-it-works" onClick={closeMenu} className="block text-gray-700 hover:text-blue-600 font-medium py-2">
                How It Works
              </a>
              <a href="#contact" onClick={closeMenu} className="block text-gray-700 hover:text-blue-600 font-medium py-2">
                Contact
              </a>
              <Link to="/developer" className="block text-gray-700 hover:text-blue-600 font-medium py-2">
                Developer
              </Link>
              <Link to="/login" className="block text-gray-700 hover:text-blue-600 font-medium py-2">
                Login
              </Link>
              <Link
                to="/register"
                className="block bg-blue-600 text-white px-6 py-2 rounded-lg font-semibold text-center hover:bg-blue-700"
              >
                Register
              </Link>
            </div>
          </div>
        )}
      </nav>

      {/* Hero Section */}
      <section className="py-20 px-4 sm:px-6 lg:px-8 bg-gray-50">
        <div className="max-w-4xl mx-auto text-center">
          <h1 className="text-5xl md:text-6xl font-bold text-gray-900 mb-6 leading-tight">
            Campus Transport,
            <span className="block text-blue-600 mt-2">Made Simple for Thapar</span>
          </h1>
          <p className="text-xl text-gray-600 mb-8 leading-relaxed">
            Request a vehicle, get it approved and follow your trip live on the map, all in one place.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              to="/register"
              className="inline-flex items-center justify-center bg-blue-600 text-white px-8 py-4 rounded-lg font-semibold hover:bg-blue-700 transition-all shadow-lg"
            >
              Get Started
            </Link>
            <a
              href="#features"
              className="inline-flex items-center justify-center bg-white text-blue-600 px-8 py-4 rounded-lg font-semibold border-2 border-blue-600 hover:bg-blue-50 transition-all"
            >
              Learn More
            </a>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="scroll-mt-16 py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl font-bold text-gray-900 mb-4">What You Can Do</h2>
            <p className="text-xl text-gray-600">From the request to the end of the trip</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            {FEATURES.map((feature, index) => (
              <div
                key={index}
                className="bg-white p-6 rounded-xl border-2 border-gray-200 hover:border-blue-600 hover:shadow-lg transition-all duration-300"
              >
                <feature.icon className="w-12 h-12 text-blue-600 mb-4" strokeWidth={1.5} />
                <h3 className="text-xl font-bold text-gray-900 mb-2">{feature.title}</h3>
                <p className="text-gray-600">{feature.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works Section */}
      <section id="how-it-works" className="scroll-mt-16 py-20 px-4 sm:px-6 lg:px-8 bg-gray-50">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl font-bold text-gray-900 mb-4">How It Works</h2>
            <p className="text-xl text-gray-600">Four steps from request to trip</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            {STEPS.map((step, index) => (
              <div key={index} className="text-center">
                <div className="inline-flex items-center justify-center w-16 h-16 bg-blue-600 rounded-full text-white text-2xl font-bold mb-4">
                  {step.number}
                </div>
                <h3 className="text-xl font-bold text-gray-900 mb-2">{step.title}</h3>
                <p className="text-gray-600">{step.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* User Roles Section */}
      <section className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl font-bold text-gray-900 mb-4">Who Is It For?</h2>
            <p className="text-xl text-gray-600">Each person gets the tools for their part</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            {ROLES.map((role, index) => (
              <div key={index} className="bg-white p-6 rounded-xl border-2 border-gray-200 hover:border-blue-600 hover:shadow-lg transition-all text-center">
                <role.icon className="w-12 h-12 text-blue-600 mx-auto mb-4" strokeWidth={1.5} />
                <h3 className="text-xl font-bold text-gray-900 mb-2">{role.title}</h3>
                <p className="text-gray-600">{role.description}</p>
                {role.link && (
                  <Link to={role.link.to} className="inline-block mt-1 font-semibold text-blue-600 hover:text-blue-700">{role.link.label}</Link>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Real totals from the server; nothing is shown until they are known */}
      {shownStats.length > 0 && (
        <section className="py-16 px-4 sm:px-6 lg:px-8 bg-blue-600">
          <div className="max-w-6xl mx-auto">
            <h2 className="text-4xl font-bold text-white mb-12 text-center">Transport in Numbers</h2>
            <div className="flex flex-wrap justify-center gap-y-8 text-center">
              {shownStats.map(({ key, label }) => (
                <div key={key} className="w-1/2 md:w-1/4 px-2">
                  <div className="text-4xl md:text-5xl font-bold text-white mb-2">{Number(stats[key]).toLocaleString('en-IN')}</div>
                  <div className="text-blue-100 text-lg">{label}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* CTA Section */}
      <section className="py-20 px-4 sm:px-6 lg:px-8 bg-gray-50">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-4xl font-bold text-gray-900 mb-4">Need a Vehicle?</h2>
          <p className="text-xl text-gray-600 mb-8">
            Log in to make a request, or create an account if you are new.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              to="/login"
              className="inline-flex items-center justify-center bg-blue-600 text-white px-8 py-4 rounded-lg font-semibold hover:bg-blue-700 transition-all shadow-lg"
            >
              Login to Your Account
            </Link>
            <Link
              to="/register"
              className="inline-flex items-center justify-center bg-white text-blue-600 px-8 py-4 rounded-lg font-semibold border-2 border-blue-600 hover:bg-blue-50 transition-all"
            >
              Create New Account
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer id="contact" className="bg-gray-900 text-white py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8 mb-8">
            {/* Company Info */}
            <div className="col-span-1 md:col-span-2">
              <img src="/images/ttms-logo.png" alt="TTMS Logo" style={{ height: '45px' }} className="mb-4 brightness-0 invert" />
              <p className="text-gray-400 mb-4">
                Transport management for Thapar Institute of Engineering & Technology.
              </p>
            </div>

            {/* Quick Links */}
            <div>
              <h4 className="text-lg font-bold text-white mb-4">Quick Links</h4>
              <ul className="space-y-2">
                <li><a href="#features" className="text-gray-400 hover:text-white transition-colors">Features</a></li>
                <li><a href="#how-it-works" className="text-gray-400 hover:text-white transition-colors">How It Works</a></li>
                <li><Link to="/developer" className="text-gray-400 hover:text-white transition-colors">Developer</Link></li>
                <li><Link to="/driver-app" className="text-gray-400 hover:text-white transition-colors">Driver App (Android)</Link></li>
                <li><Link to="/login" className="text-gray-400 hover:text-white transition-colors">Login</Link></li>
                <li><Link to="/register" className="text-gray-400 hover:text-white transition-colors">Register</Link></li>
              </ul>
            </div>

            {/* Contact */}
            <div>
              <h4 className="text-lg font-bold text-white mb-4">Contact</h4>
              <ul className="space-y-2 text-gray-400">
                <li>Transport Office</li>
                <li>Thapar Institute, Patiala</li>
              </ul>
            </div>
          </div>

          <div className="border-t border-gray-800 pt-8 text-center text-gray-400">
            <p>© {new Date().getFullYear()} Thapar Institute of Engineering & Technology. All rights reserved.</p>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
