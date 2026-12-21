import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Building2, Car, FileText, ShieldCheck, Users } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Footer from '../../components/layout/Footer';
import Loader from '../../components/common/Loader';
import { useAuth } from '../../context/AuthContext';

const DEVELOPER = {
  name: 'Raushan Raj',
  photo: '/images/developer.jpg',
  role: 'Student developer',
  department: 'Computer Science & Engineering Department (CSED)',
  institute: 'Thapar Institute of Engineering & Technology, Patiala',
};

const PEOPLE = [
  { icon: FileText, title: 'Faculty and staff', text: 'Request a vehicle and follow the request until the trip is done.' },
  { icon: Users, title: 'Department heads', text: 'Approve or reject requests from their department.' },
  { icon: ShieldCheck, title: 'Registrar', text: 'Reviews the requests sent for final approval.' },
  { icon: Building2, title: 'Transport office', text: 'Reviews requests, assigns vehicles and drivers, and exports records.' },
  { icon: Car, title: 'Drivers', text: 'See their assigned trips and log the details of each journey.' },
];

const AboutContent = () => (
  <div className="max-w-4xl space-y-12">
    <header>
      <h1 className="text-3xl font-bold text-gray-900">About this system</h1>
      <p className="mt-3 text-lg text-gray-600 leading-relaxed max-w-2xl">
        The Thapar Transport Management System (TTMS) handles university vehicle requests
        online, from the first request and its approvals to the driver's trip record.
      </p>
    </header>

    <section aria-labelledby="developer-heading">
      <h2 id="developer-heading" className="text-xl font-semibold text-gray-900 mb-4">Developer</h2>
      <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-6 sm:p-8 flex flex-col sm:flex-row gap-6">
        <img
          src={DEVELOPER.photo}
          alt={DEVELOPER.name}
          width="128"
          height="128"
          className="w-32 h-32 shrink-0 rounded-full object-cover"
        />
        <div>
          <h3 className="text-2xl font-bold text-gray-900">{DEVELOPER.name}</h3>
          <p className="text-blue-600 font-medium mt-1">{DEVELOPER.role}</p>
          <p className="text-gray-700 mt-3">{DEVELOPER.department}</p>
          <p className="text-gray-600">{DEVELOPER.institute}</p>
          <p className="text-gray-600 mt-4 leading-relaxed max-w-xl">
            Designed and built TTMS to replace paper transport forms with one place to
            request, approve and track a trip.
          </p>
        </div>
      </div>
    </section>

    <section aria-labelledby="people-heading">
      <h2 id="people-heading" className="text-xl font-semibold text-gray-900 mb-4">Who uses it</h2>
      <ul className="bg-white border border-gray-200 rounded-xl shadow-sm divide-y divide-gray-100">
        {PEOPLE.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-4 px-6 py-4">
            <Icon className="w-5 h-5 mt-0.5 shrink-0 text-blue-600" aria-hidden="true" />
            <div className="sm:flex sm:gap-4">
              <p className="font-medium text-gray-900 sm:w-44 shrink-0">{title}</p>
              <p className="text-gray-600">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  </div>
);

// Open to everyone: signed-in users see it inside the app, visitors get a simple page.
const About = () => {
  const { user, loading } = useAuth();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <Loader size="lg" />
      </div>
    );
  }

  if (user) {
    return (
      <DashboardLayout>
        <AboutContent />
      </DashboardLayout>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <nav className="bg-white border-b border-gray-200">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/">
            <img src="/images/ttms-logo.png" alt="TTMS home" className="h-10" />
          </Link>
          <Link to="/" className="inline-flex items-center gap-2 font-medium text-gray-700 hover:text-blue-600 transition-colors">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Back to home
          </Link>
        </div>
      </nav>
      <main className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <AboutContent />
      </main>
      <Footer />
    </div>
  );
};

export default About;
