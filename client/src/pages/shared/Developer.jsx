import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ClipboardCheck, GraduationCap, Monitor, Route, Smartphone } from 'lucide-react';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Footer from '../../components/layout/Footer';
import Loader from '../../components/common/Loader';
import { useAuth } from '../../context/AuthContext';

const DEVELOPER = {
  name: 'Raushan Raj',
  photo: '/images/developer.jpg',
  role: 'Designer and developer of TTMS',
  department: 'Computer Science & Engineering Department (CSED)',
  institute: 'Thapar Institute of Engineering & Technology, Patiala',
  // For example { label: 'LinkedIn', href: 'https://…' } or { label: 'name@example.com', href: 'mailto:…' }
  links: [],
};

// What the system does is on the home page. This is the work behind it.
const WORK = [
  { icon: Route, title: 'The process', text: 'Turned the paper transport form into clear steps, from the request and its approvals to the finished trip.' },
  { icon: Monitor, title: 'The website', text: 'Designed and built the pages for requesters, department heads, the Registrar and the Transport Office.' },
  { icon: Smartphone, title: 'The driver app', text: 'Made an Android app for drivers, with their trips and live location.' },
  { icon: ClipboardCheck, title: 'Testing and care', text: 'Tests every update before it goes live, and keeps a daily backup of all records.' },
];

const DeveloperContent = () => (
  <div className="max-w-4xl mx-auto space-y-10">
    <section className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
      <div className="h-2 bg-blue-600" />
      <div className="p-6 sm:p-10 flex flex-col sm:flex-row items-center sm:items-start gap-8 text-center sm:text-left">
        <img src={DEVELOPER.photo} alt={DEVELOPER.name} width="192" height="192" className="w-44 h-44 sm:w-48 sm:h-48 shrink-0 rounded-2xl object-cover shadow-md" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-blue-700">Developer</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold text-gray-900">{DEVELOPER.name}</h1>
          <p className="mt-1 text-lg text-gray-700">{DEVELOPER.role}</p>
          <p className="mt-5 flex items-start justify-center sm:justify-start gap-2.5 text-gray-700">
            <GraduationCap className="w-5 h-5 mt-0.5 shrink-0 text-blue-600" aria-hidden="true" />
            <span><span className="block font-medium text-gray-900">Student, {DEVELOPER.department}</span>{DEVELOPER.institute}</span>
          </p>
          {DEVELOPER.links.length > 0 && (
            <ul className="mt-5 flex flex-wrap justify-center sm:justify-start gap-3">
              {DEVELOPER.links.map(({ label, href }) => (
                <li key={href}>
                  <a href={href} target="_blank" rel="noopener noreferrer" className="inline-block px-4 py-2 rounded-lg border border-gray-300 font-medium text-gray-800 hover:border-blue-600 hover:text-blue-700">{label}</a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p className="px-6 sm:px-10 py-6 border-t border-gray-100 bg-gray-50 text-lg text-gray-800 leading-relaxed">
        I designed and built the Thapar Transport Management System to replace paper transport forms
        with one place to request, approve and track a trip.
      </p>
    </section>

    <section aria-labelledby="work-heading">
      <h2 id="work-heading" className="text-xl font-semibold text-gray-900 mb-4">Work on this project</h2>
      <ul className="grid sm:grid-cols-2 gap-4">
        {WORK.map(({ icon: Icon, title, text }) => (
          <li key={title} className="bg-white border border-gray-200 rounded-xl shadow-sm p-6">
            <Icon className="w-6 h-6 text-blue-600" aria-hidden="true" />
            <h3 className="mt-3 font-semibold text-gray-900">{title}</h3>
            <p className="mt-1 text-gray-600 leading-relaxed">{text}</p>
          </li>
        ))}
      </ul>
    </section>
  </div>
);

// Open to everyone: signed-in users see it inside the app, visitors get a simple page.
const Developer = () => {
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
        <DeveloperContent />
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
      <main className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <DeveloperContent />
      </main>
      <Footer />
    </div>
  );
};

export default Developer;
